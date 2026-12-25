import { useNavigate, useRouterState } from '@tanstack/react-router';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { forgetFile, loadSample, NeedsFile, resumeUpload, uploadKey, useJob, useSampleJob, type Job } from '~/client/uploads';
import { useCan, useWorkspace } from '~/client/workspace';
import type { Unfinished as Item } from '~/core/types';
import { Button } from '~/components/ui/button';

/** Loads and uploads that stopped partway, each with a way on and a way back. */
export function Unfinished() {
  const { meta, store } = useWorkspace();
  const can = useCan('editor');
  const sample = useSampleJob(meta.id);
  if (store.mode !== 'live' || !can) return null;
  const stopped = meta.unfinished.some((u) => u.kind === 'sample');
  return (
    <>
      {sample && !stopped && <Strip job={sample} text='The sample is loading.' />}
      {meta.unfinished.map((u) => (u.kind === 'sample' ? <SampleStrip key='sample' item={u} job={sample} /> : <FileStrip key={u.id} item={u} />))}
    </>
  );
}

const soFar = (u: Item) => (u.parts ? `${u.have} of ${u.parts} parts ${u.have === 1 ? 'is' : 'are'} in, and ` : '');

function Strip({ text, job, children }: { text: string; job: Job | null; children?: React.ReactNode }) {
  const path = useRouterState({ select: (s) => s.location.pathname });
  // The page that started it shows its own progress.
  if (job && job.place === path) return null;
  return (
    <section aria-label='Not finished' className='mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-y border-foreground py-2.5' data-testid='unfinished'>
      <p className='min-w-0 grow basis-72 break-words'>{text}</p>
      {job ? <span className='figures min-h-8 content-center text-muted-foreground' role='status'>{Math.round(job.progress * 100)}%</span> : <span className='flex flex-wrap gap-2'>{children}</span>}
    </section>
  );
}

function SampleStrip({ item, job }: { item: Item; job: Job | null }) {
  const { meta, store, refresh } = useWorkspace();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const go = async (work: () => Promise<unknown>, done: () => Promise<unknown> | void) => {
    setBusy(true);
    try {
      await work();
      await refresh('data');
      await done();
    } catch (e) {
      toast.error((e as Error).message);
      await refresh('all').catch(() => {});
    } finally {
      setBusy(false);
    }
  };
  return (
    <Strip job={job} text={job ? 'The sample is loading.' : item.parts ? `The sample hasn’t finished loading. ${soFar(item)}nothing shows until all of it is.` : 'The sample stopped loading partway, so some of it is missing.'}>
      <Button size='sm' disabled={busy} onClick={() => void go(() => loadSample(store, meta.id), () => navigate({ to: '/dashboard/$ws', params: { ws: meta.id }, search: { vs: 'year' } }))}>Finish loading</Button>
      <Button size='sm' variant='outline' disabled={busy} onClick={() => void go(() => store.call('sample.remove', {}), () => void toast('The sample was removed.'))}>Remove the sample</Button>
    </Strip>
  );
}

function FileStrip({ item: u }: { item: Extract<Item, { kind: 'csv' }> }) {
  const { meta, store, refresh } = useWorkspace();
  const job = useJob(uploadKey(meta.id, u.fingerprint ?? u.id));
  const [busy, setBusy] = useState(false);
  const [needs, setNeeds] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const name = u.fileName ? `“${u.fileName}”` : 'An upload';
  const go = async (work: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await work();
      await refresh('data');
      toast(done);
    } catch (e) {
      if (e instanceof NeedsFile) setNeeds(true);
      else {
        toast.error((e as Error).message);
        await refresh('all').catch(() => {});
      }
    } finally {
      setBusy(false);
    }
  };
  const finish = (file?: File) => go(() => resumeUpload(store, meta.id, u, file), `${name} is in ${u.tableName}.`);
  return (
    <Strip job={job} text={job ? `${name} is uploading to ${u.tableName}.` : needs ? `This browser doesn’t have ${name}. Choose the same file to carry on where it stopped.` : `${name} hasn’t finished uploading to ${u.tableName}. ${soFar(u)}none of its rows count yet.`}>
      {u.parts > 0 && (needs
        ? <Button size='sm' disabled={busy} onClick={() => picker.current?.click()}>Choose the file</Button>
        : <Button size='sm' disabled={busy} onClick={() => void finish()}>Finish uploading</Button>)}
      <Button size='sm' variant='outline' disabled={busy} onClick={() => void go(async () => {
        await store.call('import.cancel', { id: u.id });
        await forgetFile(u.fingerprint);
      }, `${name} was discarded.`)}>Discard</Button>
      <input ref={picker} type='file' accept='.csv,.tsv,.txt,text/csv' className='sr-only' tabIndex={-1} aria-label={`Choose ${u.fileName} again`} onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) void finish(f);
      }} />
    </Strip>
  );
}
