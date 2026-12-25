import { useSyncExternalStore } from 'react';
import { config } from '~/config';
import type { DateOrder, FieldMap } from '~/core/csv';
import { sha256 } from '~/core/parts';
import type { OpInput } from '~/server/ops';
import { AppError, type Store } from './ask';
import { CsvReader } from './csv';

/**
 * Sends the sample and CSV files in parts, a few at a time. Every step can be
 * repeated, so a lost connection is retried and a stopped upload carries on.
 */

/* ---------- What is running in this window ---------- */

/** `place` is the page that shows the progress itself, if one does. */
export type Job = { name: string; progress: number; place: string | null };
const jobs = new Map<string, { job: Job; end: Promise<unknown> }>();
const watchers = new Set<() => void>();
const tell = () => watchers.forEach((f) => f());
const watch = (f: () => void) => (watchers.add(f), () => void watchers.delete(f));
const sampleKey = (ws: string) => `${ws}/sample`;
export const uploadKey = (ws: string, id: string) => `${ws}/${id}`;
/** Progress from 0 to 1, or null while nothing with this name runs here. */
export function useJob(key: string): Job | null {
  const get = () => jobs.get(key)?.job ?? null;
  return useSyncExternalStore(watch, get, () => null);
}
/** Progress of the upload of a file with this name. */
export function useAnyUpload(ws: string, name: string): number | null {
  const get = () => [...jobs].find(([k, j]) => k.startsWith(`${ws}/`) && j.job.name === name)?.[1].job.progress ?? null;
  return useSyncExternalStore(watch, get, () => null);
}
export const useSampleJob = (ws: string) => useJob(sampleKey(ws));

/** Pressing a button twice joins the work that is already going on. */
function run<T>(key: string, name: string, place: string | null, work: (progress: (p: number) => void) => Promise<T>): Promise<T> {
  const now = jobs.get(key);
  if (now) return now.end as Promise<T>;
  const set = (progress: number) => {
    const j = jobs.get(key);
    if (j) j.job = { ...j.job, progress };
    tell();
  };
  const end = Promise.resolve().then(() => work(set)).finally(() => (jobs.delete(key), tell()));
  jobs.set(key, { job: { name, progress: 0, place }, end });
  tell();
  return end;
}

/* ---------- Sending ---------- */

/** Worth another try: the server never answered, or had trouble of its own. */
export const passing = (e: unknown) => !(e instanceof AppError) || e.status === 0 || e.status >= 500;
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
export async function steady<T>(work: () => Promise<T>, waits = [500, 2000]): Promise<T> {
  for (let i = 0; ; i++)
    try {
      return await work();
    } catch (e) {
      if (!passing(e) || i >= waits.length) throw e;
      await pause(waits[i]);
    }
}

/** Sends the parts that are missing. Stops early when another window has finished. */
export async function sendParts(parts: number, have: number[], send: (part: number) => Promise<{ state: 'open' | 'done' }>, progress: (p: number) => void) {
  const there = new Set(have);
  const left = Array.from({ length: parts }, (_, i) => i).filter((i) => !there.has(i));
  let sent = have.length;
  let over = false;
  // The last step, which makes the rows live, is worth about 1 part.
  const show = () => progress(sent / (parts + 1));
  show();
  await Promise.all(
    Array.from({ length: Math.min(config.partsAtOnce, left.length) }, async () => {
      for (let p = left.shift(); p !== undefined && !over; p = left.shift()) {
        const part = p;
        try {
          if ((await steady(() => send(part))).state === 'done') over = true;
        } catch (e) {
          over = true;
          throw e;
        }
        sent++;
        show();
      }
    })
  );
}

/** Loads the sample, or carries on with a load that stopped. */
export const loadSample = (store: Store, ws: string, place: string | null = null) =>
  run(sampleKey(ws), 'Loading the sample', place, async (progress) => {
    const s = await steady(() => store.call('sample.start', {}));
    if (s.state === 'done') return;
    await sendParts(s.parts, s.have, (part) => store.call('sample.part', { part }), progress);
    await steady(() => store.call('sample.finish', {}));
  });

/** How a file was read. The same file and plan give the same rows and parts. */
export type FilePlan = { map: FieldMap; zone: string; order: DateOrder };
type Reader = Pick<CsvReader, 'hold' | 'cut' | 'part'>;
type Begin = Omit<OpInput<'import.start'>, 'parts' | 'total' | 'fingerprint' | 'plan' | 'zone'>;
export type Sent = { state: 'added' | 'before'; id: string; tableId: string; at: number };

/**
 * Uploads the rows a reader has checked. `before` means the same rows were
 * already added, and nothing was sent.
 */
export async function uploadFile(store: Store, ws: string, o: { place: string; file: File; reader: Reader; plan: FilePlan; begin: Begin }): Promise<Sent> {
  const { place, file, reader, plan, begin } = o;
  const done = reader.hold();
  try {
    const cut = await reader.cut();
    const { again: _, fileName: __, ...what } = begin;
    // The rows, where they go, and what happens to them there.
    const fingerprint = await sha256(JSON.stringify([cut.hash, what]));
    return await run(uploadKey(ws, fingerprint), file.name, place, async (progress): Promise<Sent> => {
      const live = store.mode === 'live';
      if (live) await shelf.put(fingerprint, file);
      const s = await steady(() => store.call('import.start', { ...begin, parts: cut.parts, total: cut.total, fingerprint, zone: plan.zone, plan: JSON.stringify({ ...plan, rows: cut.hash }) }));
      const sent = { id: s.id, tableId: s.tableId, at: s.at };
      if (s.state === 'done') {
        await shelf.drop(fingerprint);
        return { state: 'before', ...sent };
      }
      try {
        await finish(store, s, reader, progress);
      } catch (e) {
        // A mistake can't be finished later, so it leaves nothing behind.
        if (!live || (!passing(e) && (e as AppError).status === 400)) await store.call('import.cancel', { id: s.id }).catch(() => {});
        throw e;
      }
      await shelf.drop(fingerprint);
      return { state: 'added', ...sent };
    });
  } finally {
    done();
  }
}

async function finish(store: Store, s: { id: string; parts: number; have: number[] }, reader: Reader, progress: (p: number) => void) {
  await sendParts(s.parts, s.have, async (part) => store.call('import.rows', { id: s.id, part, rows: await reader.part(part) }), progress);
  await steady(() => store.call('import.commit', { id: s.id }));
}

export class NeedsFile extends Error {}
/** Carries on with an upload, with the file this browser kept or one chosen again. */
export const resumeUpload = (store: Store, ws: string, u: { id: string; fingerprint: string | null; fileName: string }, chosen?: File) =>
  run(uploadKey(ws, u.fingerprint ?? u.id), u.fileName, null, async (progress) => {
    const file = chosen ?? (u.fingerprint ? await shelf.get(u.fingerprint) : null);
    if (!file) throw new NeedsFile(`Choose ${u.fileName || 'the file'} again to finish it.`);
    const s = await steady(() => store.call('import.resume', { id: u.id }));
    if (s.state === 'undone') throw new AppError('This upload was undone.', 409);
    if (s.state === 'open') {
      const plan = JSON.parse(s.plan ?? '{}') as FilePlan & { rows: string };
      const reader = new CsvReader();
      try {
        const parsed = await reader.parse(file, plan.zone);
        if (!parsed.ok) throw new AppError(parsed.message);
        await reader.check({ map: plan.map, zone: plan.zone, order: plan.order });
        if ((await reader.cut()).hash !== plan.rows) throw new AppError('This is not the same file, or it has changed. Choose the original, or discard this upload and start a new one.');
        await finish(store, { id: u.id, parts: s.parts, have: s.have }, reader, progress);
      } finally {
        reader.close();
      }
    }
    if (u.fingerprint) await shelf.drop(u.fingerprint);
  });
export const forgetFile = (fingerprint: string | null) => (fingerprint ? shelf.drop(fingerprint) : Promise.resolve());

/* ---------- Files this browser keeps until their upload is finished ---------- */

const open = () =>
  new Promise<IDBDatabase>((ok, no) => {
    const r = indexedDB.open('plotline-uploads', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
async function on<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  // Private windows may refuse. The upload still works, and asks for the file later.
  try {
    const db = await open();
    return await new Promise<T | undefined>((ok, no) => {
      const t = db.transaction('files', mode);
      const r = f(t.objectStore('files'));
      t.oncomplete = () => (db.close(), ok(r ? r.result : undefined));
      t.onerror = t.onabort = () => (db.close(), no(t.error));
    });
  } catch {
    return undefined;
  }
}
type Kept = { file: File; at: number };
const shelf = {
  async put(key: string, file: File) {
    const old = Date.now() - config.undoHours * 3_600_000;
    await on('readwrite', (s) => {
      const c = s.openCursor();
      c.onsuccess = () => {
        if (!c.result) return;
        if ((c.result.value as Kept).at < old) c.result.delete();
        c.result.continue();
      };
      s.put({ file, at: Date.now() } satisfies Kept, key);
    });
  },
  get: async (key: string) => (await on<Kept>('readonly', (s) => s.get(key)))?.file ?? null,
  drop: async (key: string) => void (await on('readwrite', (s) => s.delete(key)))
};
