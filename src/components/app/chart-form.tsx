import { useState } from 'react';
import { useWorkspace } from '~/client/workspace';
import { basesOf, splitsOf } from '~/core/metrics';
import type { Chart } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { chartTypeNames } from '../chart/plate';
import { AddFilter, FilterChips } from '../filters';

export const newChart = (o: Partial<Chart> & { metricIds: string[] }): Chart => ({ id: `new-${Math.random().toString(36).slice(2, 8)}`, title: '', type: 'auto', split: null, filters: [], grain: 'auto', w: 3, h: 1, ...o });

/** Builds or changes a chart: a metric, a split, filters, and how to draw it. */
export function ChartForm({ chart, onSave, onClose }: { chart: Chart | null; onSave: (c: Chart) => Promise<void>; onClose: () => void }) {
  return (
    <Dialog open={chart !== null} onOpenChange={(o) => o || onClose()}>
      {chart && <Fields key={chart.id} chart={chart} onSave={onSave} onClose={onClose} />}
    </Dialog>
  );
}

function Fields({ chart, onSave, onClose }: { chart: Chart; onSave: (c: Chart) => Promise<void>; onClose: () => void }) {
  const { meta } = useWorkspace();
  const [c, setC] = useState(chart);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const metric = meta.metrics.find((m) => m.id === c.metricIds[0]);
  const splits = metric ? splitsOf(meta, metric) : [];
  const tables = metric ? basesOf(meta, metric).map((b) => b.tableId) : [];
  const funnel = c.type === 'funnel' || c.metricIds.length > 1;
  const change = (o: Partial<Chart>) => (setC({ ...c, ...o }), setError(''));
  const isNew = chart.id.startsWith('new');
  return (
    <DialogContent className='sm:max-w-lg'>
      <DialogHeader>
        <DialogTitle>{isNew ? 'Add a chart' : 'Edit chart'}</DialogTitle>
        <DialogDescription>Plotline picks a chart that fits the metric and the split. You can choose another.</DialogDescription>
      </DialogHeader>
      <form className='grid gap-4' onSubmit={async (e) => {
        e.preventDefault();
        if (funnel && c.metricIds.length < 2) return setError('A funnel needs at least 2 metrics.');
        setBusy(true);
        try {
          await onSave({ ...c, split: funnel ? null : c.split && splits.includes(c.split) ? c.split : null });
          onClose();
        } catch (x) {
          setError((x as Error).message);
        } finally {
          setBusy(false);
        }
      }}>
        <div className='grid gap-1.5'>
          <Label htmlFor='c-title'>Title</Label>
          <Input id='c-title' maxLength={120} value={c.title} placeholder={metric ? `${metric.name}${c.split ? ` by ${c.split.toLowerCase()}` : ''}` : ''} onChange={(e) => change({ title: e.target.value })} />
        </div>
        <div className='grid gap-4 sm:grid-cols-2'>
          <div className='grid gap-1.5'>
            <Label htmlFor='c-type'>Chart</Label>
            <NativeSelect id='c-type' className='w-full' value={c.type} onChange={(e) => change({ type: e.target.value as Chart['type'], ...(e.target.value === 'funnel' ? {} : { metricIds: c.metricIds.slice(0, 1) }) })}>
              {Object.entries(chartTypeNames).map(([k, n]) => <NativeSelectOption key={k} value={k}>{n}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='c-metric'>{funnel ? 'First step' : 'Metric'}</Label>
            <MetricSelect id='c-metric' value={c.metricIds[0]} onChange={(v) => change({ metricIds: [v, ...c.metricIds.slice(1)] })} />
          </div>
          {funnel ? (
            <>
              {[1, 2, 3].slice(0, Math.min(3, c.metricIds.length)).map((i) => (
                <div key={i} className='grid gap-1.5'>
                  <Label htmlFor={`c-step-${i}`}>Step {i + 1}</Label>
                  <MetricSelect id={`c-step-${i}`} empty='None' value={c.metricIds[i] ?? ''} onChange={(v) => change({ metricIds: v ? [...c.metricIds.slice(0, i), v, ...c.metricIds.slice(i + 1)] : c.metricIds.filter((_, k) => k !== i) })} />
                </div>
              ))}
            </>
          ) : (
            <>
              <div className='grid gap-1.5'>
                <Label htmlFor='c-split'>Split by</Label>
                <NativeSelect id='c-split' className='w-full' value={c.split ?? ''} onChange={(e) => change({ split: e.target.value || null })}>
                  <NativeSelectOption value=''>Nothing</NativeSelectOption>
                  {splits.map((s) => <NativeSelectOption key={s} value={s}>{s}</NativeSelectOption>)}
                </NativeSelect>
              </div>
              <div className='grid gap-1.5'>
                <Label htmlFor='c-grain'>Step</Label>
                <NativeSelect id='c-grain' className='w-full' value={c.grain} onChange={(e) => change({ grain: e.target.value as Chart['grain'] })}>
                  <NativeSelectOption value='auto'>Follow the ruler</NativeSelectOption>
                  <NativeSelectOption value='day'>Day</NativeSelectOption>
                  <NativeSelectOption value='week'>Week</NativeSelectOption>
                  <NativeSelectOption value='month'>Month</NativeSelectOption>
                </NativeSelect>
              </div>
            </>
          )}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <FilterChips filters={c.filters} onChange={(filters) => change({ filters })} />
          <AddFilter filters={c.filters} onChange={(filters) => change({ filters })} tables={tables} label='Filter this chart' />
        </div>
        {error && <p role='alert' className='text-destructive'>{error}</p>}
        <DialogFooter>
          <Button type='button' variant='outline' onClick={onClose}>Cancel</Button>
          <Button disabled={busy}>{busy ? 'Saving…' : isNew ? 'Add chart' : 'Save chart'}</Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

export function MetricSelect({ value, onChange, id, empty, label }: { value: string; onChange: (id: string) => void; id?: string; empty?: string; label?: string }) {
  const { meta } = useWorkspace();
  return (
    <NativeSelect id={id} aria-label={label} className='w-full' value={value} onChange={(e) => onChange(e.target.value)}>
      {empty && <NativeSelectOption value=''>{empty}</NativeSelectOption>}
      {meta.metrics.map((m) => <NativeSelectOption key={m.id} value={m.id}>{m.name}</NativeSelectOption>)}
    </NativeSelect>
  );
}
