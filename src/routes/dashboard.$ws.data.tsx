import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { config } from '~/config';
import { useAction, useCan, useWorkspace } from '~/client/workspace';
import { isoDay, showDay, showRange } from '~/core/dates';
import { count } from '~/core/format';

import type { ImportRecord, Metric, TableDef } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { copy } from '~/components/app/share';
import { metricWords } from '~/components/app/metric-words';
import { cn } from '~/lib/utils';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/data')({
  head: () => seo({ title: 'Data, Plotline', noindex: true }),
  component: Data
});
const tabs = [['tables', 'Tables'], ['metrics', 'Metrics'], ['imports', 'Imports'], ['keys', 'Keys']] as const;

function Data() {
  const { meta } = useWorkspace();
  const { tab = 'tables' } = Route.useSearch();
  const can = useCan('editor');
  return (
    <div className='max-w-5xl pb-10'>
      <div className='flex flex-wrap items-end justify-between gap-4'>
        <h1 className='text-3xl leading-10 font-semibold'>Data</h1>
        {can && (tab === 'metrics' ? <Button asChild><Link to='/dashboard/$ws/metrics/$id' params={{ ws: meta.id, id: 'new' }}>New metric</Link></Button> : tab !== 'keys' && <Button asChild><Link to='/dashboard/$ws/upload' params={{ ws: meta.id }}>Upload a CSV</Link></Button>)}
      </div>
      <nav aria-label='Data' className='mt-4 mb-6 flex gap-5 border-b border-foreground'>
        {tabs.filter(([k]) => k !== 'keys' || can).map(([k, name]) => (
          <Link key={k} to='/dashboard/$ws/data' params={{ ws: meta.id }} search={(p) => ({ ...p, tab: k })} aria-current={tab === k ? 'page' : undefined} className={cn('-mb-px border-b-3 py-2', tab === k ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>{name}</Link>
        ))}
      </nav>
      {tab === 'tables' ? <Tables /> : tab === 'metrics' ? <Metrics /> : tab === 'imports' ? <Imports /> : <Keys />}
    </div>
  );
}

const Nothing = ({ children }: { children: React.ReactNode }) => <p className='max-w-xl py-6 text-lg text-muted-foreground'>{children}</p>;

function Tables() {
  const { meta } = useWorkspace();
  const used = meta.tables.reduce((a, t) => a + t.rows, 0);
  if (!meta.tables.length) return <Nothing>No tables yet. Upload a CSV and Plotline makes one from its columns.</Nothing>;
  return (
    <>
      <ul className='divide-y'>
        {meta.tables.map((t) => (
          <li key={t.id} className='relative py-4 first:pt-0 hover:bg-wash'>
            <h2 className='text-xl font-semibold'><Link to='/dashboard/$ws/tables/$id' params={{ ws: meta.id, id: t.id }} className='after:absolute after:inset-0'>{t.name}</Link></h2>
            <p className='figures text-muted-foreground'>{count(t.rows, 'row')}{t.firstDay !== null && `, ${showRange({ from: t.firstDay, to: t.lastDay! })}`}</p>
            <p className='mt-1 font-narrow text-[0.9375rem]'>{[t.dateName, ...t.columns.map((c) => c.name)].join(', ')}</p>
          </li>
        ))}
      </ul>
      <p className='figures mt-6 text-sm text-muted-foreground'>{count(used, 'row')} of {config.rowsPerWorkspace.toLocaleString('en-US')} used, in {meta.tables.length} of {config.tablesPerWorkspace} tables.</p>
    </>
  );
}

function Metrics() {
  const { meta } = useWorkspace();
  const can = useCan('editor');
  const run = useAction();
  if (!meta.metrics.length) return <Nothing>No metrics yet. A metric is a number with a name, such as revenue: the sum of 1 column in 1 table.</Nothing>;
  const save = ({ id, position, ...m }: Metric) => run('metric.save', { ...m, id, position });
  return (
    <ul className='divide-y'>
      {meta.metrics.map((m) => (
        <li key={m.id} className='grid items-center gap-x-6 gap-y-1 py-3 first:pt-0 sm:grid-cols-[1fr_auto]'>
          <div>
            <h2 className='text-lg font-semibold'>{can ? <Link to='/dashboard/$ws/metrics/$id' params={{ ws: meta.id, id: m.id }} className='hover:underline'>{m.name}</Link> : m.name}</h2>
            <p className='text-muted-foreground'>{m.meaning}</p>
            <p className='mt-0.5 font-narrow text-[0.9375rem]'>{metricWords(meta, m)}</p>
          </div>
          <label className='flex min-h-9 items-center gap-2 text-sm'>
            <Checkbox aria-label={`Show ${m.name} on the overview`} checked={m.followed} disabled={!can} onCheckedChange={(v) => void save({ ...m, followed: v === true })} /> On the overview
          </label>
        </li>
      ))}
    </ul>
  );
}

const modeWords = { add: 'Added rows', replace: 'Replaced every row', update: 'Updated by key', delete: 'Deleted rows' };
const sourceWords = { csv: '', api: 'Sent with a key', sample: 'Sample data', app: 'In the app' };
export function ImportList({ tableId }: { tableId?: string }) {
  const { meta, store, version } = useWorkspace();
  const can = useCan('editor');
  const run = useAction();
  const q = useQuery({ queryKey: ['imports', store.mode, meta.id, version], queryFn: () => store.call('imports.list', {}) });
  if (q.isError) return <div className='space-y-2 py-4'><p className='text-destructive'>{q.error.message}</p><Button size='sm' variant='outline' onClick={() => q.refetch()}>Try again</Button></div>;
  if (!q.data) return <div className='skeleton h-40' role='status' aria-label='Loading imports' />;
  const list = q.data.filter((i) => i.status !== 'open' && (!tableId || i.tableId === tableId));
  if (!list.length) return <Nothing>No imports yet. Every upload and every batch of sent rows is listed here.</Nothing>;
  const when = (i: ImportRecord) => new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: meta.timeZone }).format(i.at);
  return (
    <ul className='divide-y'>
      {list.map((i) => (
        <li key={i.id} className={cn('grid gap-x-6 gap-y-1 py-3 sm:grid-cols-[12rem_1fr_auto]', i.status === 'undone' && 'text-muted-foreground')}>
          <span className='figures text-muted-foreground'>{when(i)}</span>
          <div>
            <p><b className='font-medium'>{modeWords[i.mode]}</b>{!tableId && ` in ${i.tableName}`}{i.status === 'undone' && ', undone'}</p>
            <p className='figures text-sm text-muted-foreground'>
              {[i.added && `${count(i.added, 'row')} in`, i.removed && `${count(i.removed, 'row')} out`, i.skipped && `${count(i.skipped, 'row')} left out`, i.fileName || sourceWords[i.source], `by ${i.by}`].filter(Boolean).join(', ')}
            </p>
          </div>
          {can && i.status === 'done' && Date.now() - i.at < config.undoHours * 3_600_000 && <Button size='sm' variant='outline' onClick={() => void run('import.undo', { id: i.id }, { done: 'Import undone.' })}>Undo</Button>}
        </li>
      ))}
    </ul>
  );
}
const Imports = () => (
  <>
    <ImportList />
    <p className='mt-6 text-sm text-muted-foreground'>An import can be undone for {config.undoHours} hours.</p>
  </>
);

function Keys() {
  const { meta, store } = useWorkspace();
  const run = useAction();
  const client = useQueryClient();
  const live = store.mode === 'live';
  const keys = useQuery({ queryKey: ['keys', meta.id], queryFn: () => store.call('keys.list', {}), enabled: live });
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [made, setMade] = useState('');
  const [error, setError] = useState('');
  const [table, setTable] = useState(meta.tables[0]?.id ?? '');
  const again = () => client.invalidateQueries({ queryKey: ['keys'] });
  return (
    <div className='space-y-10'>
      <section>
        <p className='max-w-2xl text-muted-foreground'>A key lets your own system send rows to this workspace. It can add rows and nothing else. A key can send {config.requestsPerMinutePerKey} requests a minute with up to {config.rowsPerRequest.toLocaleString('en-US')} rows each.</p>
        {!live ? <p className='mt-4 border-y py-4'>Try mode has no server to send rows to. <Link to='/sign-up' className='text-now underline underline-offset-3'>Create an account</Link> to make a key.</p> : (
          <>
            {keys.isError && <p className='mt-4 text-destructive'>{keys.error.message}</p>}
            {keys.data?.length === 0 && <p className='mt-4 border-y py-4 text-muted-foreground'>No keys yet.</p>}
            <ul className='mt-4 divide-y empty:hidden'>
              {keys.data?.map((k) => (
                <li key={k.id} className='flex flex-wrap items-center gap-x-6 py-2.5'>
                  <span className='font-medium'>{k.name}</span>
                  <span className='font-mono text-sm text-muted-foreground'>plot_…{k.hint}</span>
                  <span className='grow text-sm text-muted-foreground'>Made {showDay(Math.floor(k.createdAt / 86_400_000))} by {k.by}. {k.lastUsedAt ? `Last used ${showDay(Math.floor(k.lastUsedAt / 86_400_000))}.` : 'Never used.'}</span>
                  <Button size='sm' variant='ghost' className='text-destructive' onClick={async () => (await run('key.revoke', { id: k.id }, { done: 'Key revoked. Requests with it stop working now.' }), again())}>Revoke</Button>
                </li>
              ))}
            </ul>
            <Button className='mt-4' onClick={() => (setOpen(true), setMade(''), setName(''), setError(''))}>New key</Button>
          </>
        )}
      </section>
      {meta.tables.length > 0 && (
        <section>
          <div className='flex flex-wrap items-center justify-between gap-3 border-b border-foreground pb-2'>
            <h2 className='text-lg font-semibold'>Send rows</h2>
            <NativeSelect size='sm' aria-label='Table for the example' value={table} onChange={(e) => setTable(e.target.value)}>{meta.tables.map((t) => <NativeSelectOption key={t.id} value={t.id}>{t.name}</NativeSelectOption>)}</NativeSelect>
          </div>
          <Curl table={meta.tables.find((t) => t.id === table) ?? meta.tables[0]} />
          <p className='mt-3 max-w-2xl text-muted-foreground'>Give each batch its own id. If a request times out, send it again with the same id: a batch counts once. If any row has a problem, none are added, and the answer lists each problem.</p>
        </section>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className='sm:max-w-lg'>
          {made ? (
            <>
              <DialogHeader><DialogTitle>Copy this key now</DialogTitle><DialogDescription>Plotline keeps only a hash, so it can’t show the key again.</DialogDescription></DialogHeader>
              <p className='border bg-muted p-3 font-mono text-sm break-all' data-testid='key'>{made}</p>
              <DialogFooter><Button variant='outline' onClick={() => void copy(made, 'Key')}>Copy</Button><Button onClick={() => setOpen(false)}>I saved it</Button></DialogFooter>
            </>
          ) : (
            <form className='grid gap-4' onSubmit={async (e) => {
              e.preventDefault();
              try {
                setMade((await run('key.create', { name }, { quiet: true }))!.key);
                await again();
              } catch (x) {
                setError((x as Error).message);
              }
            }}>
              <DialogHeader><DialogTitle>New key</DialogTitle><DialogDescription>Name it after the system that will use it.</DialogDescription></DialogHeader>
              <div className='grid gap-1.5'><Label htmlFor='k-name'>Name</Label><Input id='k-name' required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
              {error && <p role='alert' className='text-destructive'>{error}</p>}
              <DialogFooter><Button>Create key</Button></DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Curl({ table }: { table: TableDef }) {
  const day = isoDay(Math.floor(Date.now() / 86_400_000));
  const row = Object.fromEntries([[table.dateName, day], ...table.columns.map((c) => [c.name, c.kind === 'category' ? c.name : c.kind === 'number' ? 1 : c.kind === 'money' ? '12.50' : '1.5'])]);
  const body = JSON.stringify({ table: table.name, batch: `${day}-001`, rows: [row] }, null, 2).replaceAll("'", "'\\''");
  const text = `curl -X POST ${location.origin}/api/rows \\\n  -H 'Authorization: Bearer YOUR_KEY' \\\n  -H 'Content-Type: application/json' \\\n  -d '${body}'`;
  return (
    <div className='relative mt-4'>
      <pre className='overflow-x-auto border bg-muted p-4 pr-20 font-mono text-[0.8125rem] leading-5' tabIndex={0}>{text}</pre>
      <Button size='sm' variant='outline' className='absolute top-3 right-3' onClick={() => void copy(text, 'Example')}>Copy</Button>
    </div>
  );
}
