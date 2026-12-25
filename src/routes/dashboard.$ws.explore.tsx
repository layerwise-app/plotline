import { createFileRoute, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { dataSpan, useAction, useCan, useWorkspace } from '~/client/workspace';
import { someFilters, type PageSearch } from '~/client/search';
import { basesOf, splitsOf } from '~/core/metrics';
import type { Chart } from '~/core/types';
import { MetricSelect, newChart } from '~/components/app/chart-form';
import { FirstSteps } from '~/components/app/start';
import { ChartPlate, chartTypeNames } from '~/components/chart/plate';
import { AddFilter, FilterChips } from '~/components/filters';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/explore')({
  head: () => seo({ title: 'Explore, Plotline', noindex: true }),
  component: Explore
});

function Explore() {
  const { meta, filters, setFilters } = useWorkspace();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const can = useCan('editor');
  const [saving, setSaving] = useState(false);
  const metric = meta.metrics.find((m) => m.id === search.m) ?? meta.metrics[0];
  const splits = metric ? splitsOf(meta, metric) : [];
  const split = splits.find((s) => s === search.s) ?? null;
  const chart = useMemo<Chart>(
    () => newChart({ id: `explore-${metric?.id}-${split}-${search.type}`, metricIds: [metric?.id ?? ''], split, type: search.type ?? 'auto', w: 6, h: 2 }),
    [metric?.id, split, search.type]
  );
  if (!metric || !dataSpan(meta)) return <FirstSteps />;
  const set = (o: Partial<PageSearch>) => navigate({ search: (p) => ({ ...p, ...o }), replace: true, resetScroll: false });
  const tables = basesOf(meta, metric).map((b) => b.tableId);
  return (
    <div>
      <header className='mb-6'>
        <h1 className='text-3xl leading-10 font-semibold'>Explore</h1>
        <div className='mt-3 flex flex-wrap items-end gap-x-4 gap-y-3 border-y py-3'>
          <Pick label='Show'><MetricSelect id='x-metric' value={metric.id} onChange={(m) => set({ m, s: undefined, type: undefined })} /></Pick>
          <Pick label='Split by'>
            <NativeSelect id='x-split' className='w-full' value={split ?? ''} onChange={(e) => set({ s: e.target.value || undefined, type: undefined })}>
              <NativeSelectOption value=''>Nothing</NativeSelectOption>
              {splits.map((s) => <NativeSelectOption key={s} value={s}>{s}</NativeSelectOption>)}
            </NativeSelect>
          </Pick>
          <Pick label='As'>
            <NativeSelect id='x-type' className='w-full' value={search.type ?? 'auto'} onChange={(e) => set({ type: e.target.value === 'auto' ? undefined : (e.target.value as PageSearch['type']) })}>
              {Object.entries(chartTypeNames).filter(([k]) => k !== 'funnel').map(([k, n]) => <NativeSelectOption key={k} value={k}>{n}</NativeSelectOption>)}
            </NativeSelect>
          </Pick>
          <div className='flex flex-wrap items-center gap-2'>
            <FilterChips filters={filters} onChange={setFilters} />
            <AddFilter filters={filters} onChange={setFilters} tables={tables} />
          </div>
          {can && <Button className='sm:ml-auto' onClick={() => setSaving(true)}>Save as a chart</Button>}
        </div>
        {metric.meaning && <p className='mt-3 text-muted-foreground'>{metric.meaning}</p>}
      </header>
      <ChartPlate key={chart.id} chart={chart} heading='h2' height={460} />
      <Dialog open={saving} onOpenChange={setSaving}>
        <DialogContent>{saving && <SaveForm chart={{ ...chart, filters: someFilters(filters) ?? [], w: split ? 4 : 6, h: 1 }} name={split ? `${metric.name} by ${split.toLowerCase()}` : metric.name} onClose={() => setSaving(false)} />}</DialogContent>
      </Dialog>
    </div>
  );
}
const Pick = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className='grid min-w-0 grow gap-1 text-sm text-muted-foreground sm:w-52 sm:grow-0 [&_select]:text-foreground'>{label}{children}</label>
);

function SaveForm({ chart, name, onClose }: { chart: Chart; name: string; onClose: () => void }) {
  const { meta } = useWorkspace();
  const run = useAction();
  const navigate = useNavigate();
  const [title, setTitle] = useState(name);
  const [board, setBoard] = useState(meta.dashboards[0]?.id ?? 'new');
  const [boardName, setBoardName] = useState('');
  const [error, setError] = useState('');
  return (
    <form className='grid gap-4' onSubmit={async (e) => {
      e.preventDefault();
      const b = meta.dashboards.find((d) => d.id === board);
      try {
        const r = await run('dashboard.save', { id: b?.id, name: b?.name ?? boardName, about: b?.about ?? '', charts: [...(b?.charts ?? []), { ...chart, id: 'new', title }] }, { quiet: true, done: 'Chart saved.' });
        onClose();
        await navigate({ to: '/dashboard/$ws/boards/$id', params: { ws: meta.id, id: r!.id }, search: (p) => ({ ...p, f: undefined, m: undefined, s: undefined, type: undefined }) });
      } catch (x) {
        setError((x as Error).message);
      }
    }}>
      <DialogHeader>
        <DialogTitle>Save as a chart</DialogTitle>
        <DialogDescription>Its filters are saved with it. Its dates follow the ruler.</DialogDescription>
      </DialogHeader>
      <div className='grid gap-1.5'><Label htmlFor='sv-title'>Title</Label><Input id='sv-title' required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></div>
      <div className='grid gap-1.5'>
        <Label htmlFor='sv-board'>Dashboard</Label>
        <NativeSelect id='sv-board' className='w-full' value={board} onChange={(e) => setBoard(e.target.value)}>
          {meta.dashboards.map((d) => <NativeSelectOption key={d.id} value={d.id}>{d.name}</NativeSelectOption>)}
          <NativeSelectOption value='new'>A new dashboard</NativeSelectOption>
        </NativeSelect>
      </div>
      {board === 'new' && <div className='grid gap-1.5'><Label htmlFor='sv-name'>Dashboard name</Label><Input id='sv-name' required maxLength={80} value={boardName} onChange={(e) => setBoardName(e.target.value)} /></div>}
      {error && <p role='alert' className='text-destructive'>{error}</p>}
      <DialogFooter><Button>Save chart</Button></DialogFooter>
    </form>
  );
}
