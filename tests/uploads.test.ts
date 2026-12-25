import { beforeEach, expect, test, vi } from 'vitest';
import { cutRows } from '~/core/parts';
import type { RowIn } from '~/core/types';
import { tableIn, type Person } from '~/server/access';
import { receiveRows } from '~/server/public';
import { call, columns, once, random, row, table, upload, workspace } from './helpers';
import { contents, mixed, none, openWindow, stops, strays, unfinished } from './windows';
import { pace, raw, resetWorld } from './workers';

// Small parts, so every interruption runs quickly. The real sizes are tested with the CSV reader.
vi.mock('~/config', async (original) => {
  const { config } = await original<typeof import('~/config')>();
  return { config: { ...config, rowsPerPart: 1000 } };
});

beforeEach(() => {
  pace.wait = null;
  resetWorld();
});
const count = (t: string, where = '1') => (raw().prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${where}`).get() as { n: number }).n;
const many = (n: number, seed = 1): RowIn[] => {
  const r = random(seed);
  return Array.from({ length: n }, (_, i) => row(r.int(20000, 20400), `o${i}`, r.pick(['Orra', 'Hest', 'Selk']), r.int(0, 25000), r.int(0, 9)));
};
const file = new File(['x'], 'orders.csv');
const plan = { map: { date: 0, hour: null, columns: {} }, zone: 'UTC', order: 'mdy' } as never;
/** Stands in for the worker that reads a file, with the same cuts. */
const readerOf = (rows: RowIn[]) => {
  const cut = cutRows(rows);
  return { hold: () => () => {}, cut: async () => ({ parts: (await cut).ends.length, total: rows.length, hash: (await cut).hash }), part: async (i: number) => rows.slice((await cut).ends[i - 1] ?? 0, (await cut).ends[i]) };
};
const fresh = { table: { name: 'Orders', dateName: 'Day', columns, keyColumn: 'c1' }, mode: 'add' as const, fileName: 'orders.csv', mapped: ['c1', 'c2', 'n1', 'n2'], skipped: 0 };
type Window = Awaited<ReturnType<typeof openWindow>>;
const send = (w: Window, ws: string, rows: RowIn[], begin: Record<string, unknown> = fresh, reader = readerOf(rows)) =>
  w.uploadFile(w.store, ws, { place: '/', file, reader, plan, begin: begin as never });

const rows = many(3500);
/** The 3 kinds of upload, each into a workspace that holds 900 rows where it matters. */
const kinds = {
  'a new table': async () => fresh,
  replacing: async (who: Person, ws: string) => ({ ...fresh, table: undefined, tableId: await base(who, ws), mode: 'replace' }),
  'updating by key': async (who: Person, ws: string) => ({ ...fresh, table: undefined, tableId: await base(who, ws), mode: 'update', mapped: ['c1', 'n1'] })
};
async function base(who: Person, ws: string) {
  const t = await table(who, ws);
  await upload(who, ws, t.id, many(900, 7));
  return t.id;
}

test.each(Object.keys(kinds) as (keyof typeof kinds)[])('%s: stopped after any call, nothing changes until it is finished', async (kind) => {
  let { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  expect((await send(w, ws, rows, await kinds[kind](owner, ws))).state).toBe('added');
  const [calls, want] = [w.calls(), contents(ws)];
  expect(calls).toBe(6);
  for (const stop of stops(calls)) for (const choice of ['again', 'discard'] as const) {
    resetWorld();
    ({ owner, ws } = await workspace());
    const begin = await kinds[kind](owner, ws);
    const before = contents(ws);
    const first = await openWindow(owner, ws, stop);
    await expect(send(first, ws, rows, begin)).rejects.toThrow('closed');
    const over = stop.after === calls - 1 && stop.lost === 'answered';
    const left = await unfinished(owner, ws);
    expect(contents(ws), JSON.stringify(stop)).toEqual(over ? want : before);
    expect(left).toHaveLength(over || (stop.after === 0 && stop.lost === 'asked') ? 0 : 1);
    if (choice === 'discard') {
      if (left[0]?.kind === 'csv') await call(owner, ws, 'import.cancel', { id: left[0].id });
      expect(contents(ws)).toEqual(over ? want : before);
      expect(strays()).toEqual(none);
      expect(count('data_import', `status = 'open'`)).toBe(0);
      continue;
    }
    const second = await openWindow(owner, ws);
    const r = await send(second, ws, rows, begin);
    // A finished new table is recognized instead of added a second time.
    if (over && kind === 'a new table') expect(r.state).toBe('before');
    expect(contents(ws), JSON.stringify(stop)).toEqual(want);
    expect(await unfinished(owner, ws)).toEqual([]);
  }
});

test.each([1, 2, 3, 4])('2 windows sending the same file add it once (seed %i)', async (seed) => {
  const { owner, ws } = await workspace();
  const [a, b] = [await openWindow(owner, ws), await openWindow(owner, ws)];
  mixed(random(seed).next);
  await Promise.all([send(a, ws, rows), new Promise((ok) => setTimeout(ok, seed * 8)).then(() => send(b, ws, rows))]);
  pace.wait = null;
  expect(contents(ws).rows.Orders.rows).toHaveLength(rows.length);
  expect([count('data_table'), count('data_row'), count('data_import')]).toEqual([1, rows.length, 1]);
});

test('pressed twice, a file is sent once', async () => {
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  const reader = readerOf(rows);
  // Answers take a moment, as they do over a network.
  mixed(() => 0);
  await Promise.all([send(w, ws, rows, fresh, reader), send(w, ws, rows, fresh, reader)]);
  expect(w.calls()).toBe(6);
  expect(count('data_row')).toBe(rows.length);
});

test('adding the same file twice asks first', async () => {
  const { owner, ws } = await workspace();
  const id = await base(owner, ws);
  const begin = { ...fresh, table: undefined, tableId: id };
  const w = await openWindow(owner, ws);
  const few = many(500, 3);
  const one = await send(w, ws, few, begin);
  const two = await send(w, ws, few, begin);
  expect([one.state, two.state, two.id]).toEqual(['added', 'before', one.id]);
  expect((await tableIn(ws, id)).rows).toBe(1400);
  expect((await send(w, ws, few, { ...begin, again: true })).state).toBe('added');
  expect((await tableIn(ws, id)).rows).toBe(1900);
  // An undone upload does not count as added.
  await call(owner, ws, 'import.undo', { id: one.id });
  const last = (await call(owner, ws, 'imports.list', {})).find((i) => i.status === 'done' && i.added === 500)!;
  await call(owner, ws, 'import.undo', { id: last.id });
  expect((await send(w, ws, few, begin)).state).toBe('added');
  expect((await tableIn(ws, id)).rows).toBe(1400);
});

test('an unfinished table stays out of every screen, and the API can’t reach it', async () => {
  const { owner, ws } = await workspace();
  const s = await call(owner, ws, 'import.start', { ...fresh, ...once(), parts: 2, total: 2 });
  await call(owner, ws, 'import.rows', { id: s.id, part: 0, rows: [row(20000, 'a', 'Orra', 1)] });
  expect((await call(owner, ws, 'workspace.get', {})).tables).toEqual([]);
  expect(await call(owner, ws, 'imports.list', {})).toEqual([]);
  await expect(call(owner, ws, 'rows.list', { tableId: s.tableId, range: null, filters: [], search: '', page: 0 })).rejects.toMatchObject({ status: 404 });
  await expect(call(owner, ws, 'query', { queries: [{ q: 'daily', part: { tableId: s.tableId, agg: 'count', column: null, filters: [], split: null } }] })).rejects.toThrow();
  const { key } = await call(owner, ws, 'key.create', { name: 'Till' });
  const res = await receiveRows(new Request('https://plotline.test/api/rows', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify({ table: 'Orders', batch: 'b1', rows: [{ Day: '2024-10-04', Order: 'z' }] }) }));
  expect(res.status).toBe(404);
  // It can't be finished with a part missing.
  await expect(call(owner, ws, 'import.commit', { id: s.id })).rejects.toMatchObject({ status: 409 });
  await expect(call(owner, ws, 'import.rows', { id: s.id, part: 2, rows: [] })).rejects.toThrow('no such part');
  await call(owner, ws, 'import.rows', { id: s.id, part: 0, rows: [row(20000, 'a', 'Orra', 1)] });
  await call(owner, ws, 'import.rows', { id: s.id, part: 1, rows: [row(20001, 'b', 'Orra', 1)] });
  await call(owner, ws, 'import.commit', { id: s.id });
  // A late repeat, after it is finished.
  expect(await call(owner, ws, 'import.rows', { id: s.id, part: 1, rows: [row(20001, 'b', 'Orra', 1)] })).toEqual({ state: 'done' });
  await call(owner, ws, 'import.commit', { id: s.id });
  expect((await tableIn(ws, s.tableId)).rows).toBe(2);
});

test('a time zone changed partway moves the rows that wait, too', async () => {
  const { owner, ws } = await workspace();
  const at = Date.UTC(2026, 4, 14, 2, 30);
  const timed = (order: string): RowIn => ({ ...row(at / 86_400_000 | 0, order, 'Orra', 1), at, hour: 2 });
  const s = await call(owner, ws, 'import.start', { ...fresh, ...once(), parts: 2, total: 2, zone: 'UTC' });
  await call(owner, ws, 'import.rows', { id: s.id, part: 0, rows: [timed('a')] });
  await call(owner, ws, 'workspace.update', { name: 'W', timeZone: 'America/New_York', weekStart: 0 });
  await call(owner, ws, 'import.rows', { id: s.id, part: 1, rows: [timed('b')] });
  await call(owner, ws, 'import.commit', { id: s.id });
  const list = raw().prepare('SELECT day, hour FROM data_row').all().map((r) => ({ ...r }));
  const day = Date.UTC(2026, 4, 13) / 86_400_000;
  expect(list).toEqual([{ day, hour: 22 }, { day, hour: 22 }]);
  expect((await tableIn(ws, s.tableId)).firstDay).toBe(day);
});

test('a file with a mistake in it leaves nothing behind', async () => {
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  await expect(send(w, ws, [{ ...row(20000, 'a', 'Orra', 1), c: ['a'] }])).rejects.toThrow('does not fit');
  expect([count('data_import'), count('data_table')]).toEqual([0, 0]);
});

test('the server’s trouble is waited out', async () => {
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  let n = 0;
  const { call: real } = w.store;
  w.store.call = (async (op: never, input: never) => {
    // Every 3rd answer is lost, after the work was done.
    const out = await real(op, input);
    if (++n % 3 === 0) throw new TypeError('Failed to fetch');
    return out;
  }) as never;
  await send(w, ws, rows);
  expect(count('data_row')).toBe(rows.length);
}, 60_000);
