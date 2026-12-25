import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { toast } from 'sonner';
import { loadSample, useSampleJob } from '~/client/uploads';
import { useCan, useWorkspace } from '~/client/workspace';
import { company } from '~/sample/skerry-line';
import { Button } from '~/components/ui/button';

/** An empty workspace: 3 steps, or the sample. */
export function FirstSteps() {
  const { meta, store, refresh } = useWorkspace();
  const navigate = useNavigate();
  const editor = useCan('editor');
  const owner = useCan('owner');
  const job = useSampleJob(meta.id);
  const [busy, setBusy] = useState(false);
  const stopped = meta.unfinished.some((u) => u.kind === 'sample');
  const hasRows = meta.tables.some((t) => t.rows > 0);
  const steps = [
    { done: meta.timeZone !== 'UTC', title: 'Check the time zone', text: `Days and weeks follow it. It is set to ${meta.timeZone.replaceAll('_', ' ')} now.`, to: '/dashboard/$ws/settings' as const, label: 'Open settings', can: owner },
    { done: hasRows, title: 'Add your data', text: 'Upload a CSV with 1 date column, or send rows from your own system.', to: '/dashboard/$ws/upload' as const, label: 'Upload a CSV', can: editor },
    { done: meta.metrics.length > 0, title: 'Name a number to watch', text: 'Pick a column to add up, count, or average. It becomes your first chart.', to: '/dashboard/$ws/metrics/$id' as const, label: 'Define a metric', can: editor && hasRows }
  ];
  if (!editor) return <p className='max-w-xl py-16 text-lg'>There is no data here yet. An owner or an editor can add it.</p>;
  return (
    <div className='max-w-3xl pb-16'>
      <h1 className='text-3xl leading-10 font-semibold'>Start with 1 table</h1>
      <p className='mt-1 text-lg text-muted-foreground'>3 steps, and the first chart can explain itself.</p>
      <ol className='mt-8 border-t border-foreground'>
        {steps.map((s, i) => (
          <li key={s.title} className='grid grid-cols-[2.5rem_1fr] items-center gap-x-2 gap-y-3 border-b py-5 sm:grid-cols-[2.5rem_1fr_auto]'>
            <span className='figures self-start text-2xl leading-7 text-muted-foreground'>{i + 1}</span>
            <div>
              <h2 className='text-lg font-semibold'>{s.title}{s.done && <span className='ml-2 text-sm font-normal text-muted-foreground'>Done</span>}</h2>
              <p className='text-muted-foreground'>{s.text}</p>
            </div>
            <Button className='col-start-2 justify-self-start sm:col-start-3' variant={!s.done && steps.slice(0, i).every((x) => x.done || !x.can || x === steps[0]) && i > 0 && s.can ? 'default' : 'outline'} disabled={!s.can} asChild={s.can}>
              {s.can ? <Link to={s.to} params={{ ws: meta.id, id: 'new' }}>{s.label}</Link> : s.label}
            </Button>
          </li>
        ))}
      </ol>
      {!hasRows && (busy || !stopped) && store.mode === 'live' && (
        <div className='mt-10'>
          <h2 className='text-lg font-semibold'>Or look around first</h2>
          <p className='mt-1 max-w-xl text-muted-foreground'>Load {company.name}, a fictional ferry company with 18 months of bookings, sailings, and site visits. You can delete its 3 tables later.</p>
          <Button variant='outline' className='mt-4' disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              await loadSample(store, meta.id, location.pathname);
              await refresh('data');
              await navigate({ to: '/dashboard/$ws', params: { ws: meta.id }, search: { vs: 'year' } });
            } catch (e) {
              toast.error((e as Error).message);
              // What arrived is kept, and the page offers to finish it.
              await refresh('all').catch(() => {});
            } finally {
              setBusy(false);
            }
          }}>
            {busy ? <span className='figures'>Loading, {Math.round((job?.progress ?? 0) * 100)}%</span> : 'Load the sample data'}
          </Button>
        </div>
      )}
    </div>
  );
}
