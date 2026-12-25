import { useState, type ReactNode, type RefObject } from 'react';
import { useMetric, useTotals, useWorkspace } from '~/client/workspace';
import { rangeLength, showRange } from '~/core/dates';
import { count, show, showKey } from '~/core/format';
import { columnById, valueOf, type Measure } from '~/core/metrics';
import type { Part } from '~/core/types';
import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';
import { usePanel, type NumberView } from './panel';
import { RowsTable } from './rows';

/** A part of a formula in words, such as "Sum of Revenue in Bookings". */
export function partWords(p: Part, tables: { id: string; name: string; columns: { id: string; name: string }[] }[]): string {
  const t = tables.find((x) => x.id === p.tableId);
  const c = columnById(t as never, p.column)?.name ?? '';
  const where = `in ${t?.name ?? 'a deleted table'}`;
  return p.agg === 'count' ? `Number of rows ${where}` : p.agg === 'sum' ? `Sum of ${c} ${where}` : p.agg === 'filled' ? `Number of rows with ${c} ${where}` : `Different values of ${c} ${where}`;
}
const raw = (v: number, scale: number, money: boolean) => show(v / 10 ** scale, money ? 'money' : 'number', scale ? Math.min(scale, 2) : 0);

export function Inspector({ view, heading }: { view: NumberView; heading: RefObject<HTMLHeadingElement | null> }) {
  const { meta, store } = useWorkspace();
  const { push } = usePanel();
  const metric = useMetric(view.metricId);
  const [side, setSide] = useState<'top' | 'bottom'>('top');
  const { reply, error, retry } = useTotals({ metricId: view.metricId, filters: view.filters, chart: view.chart }, [view.range]);
  if (!metric) return <p>This metric no longer exists.</p>;
  if (error)
    return (
      <div className='space-y-2'>
        <p className='text-destructive'>{error.message}</p>
        <Button variant='outline' size='sm' onClick={() => retry()}>Try again</Button>
      </div>
    );
  if (!reply) return <div className='skeleton h-72' role='status' aria-label='Loading' />;
  const m: Measure = reply.measure;
  const value = valueOf(m, reply.top.all[0], reply.bottom?.all[0] ?? null);
  const part = side === 'top' || !m.bottom ? m.top : m.bottom;
  const table = meta.tables.find((t) => t.id === part.tableId);
  const money = (p: Part) => columnById(meta.tables.find((t) => t.id === p.tableId), p.column)?.kind === 'money' && p.agg === 'sum';
  const rows = (side === 'top' ? reply.top : (reply.bottom ?? reply.top)).rows[0];
  return (
    <div className='space-y-5'>
      <div>
        <h2 ref={heading} tabIndex={-1} className='text-xl leading-7 font-semibold outline-none'>{metric.name}</h2>
        <p className='text-[2rem] leading-10 font-semibold'>{show(value, metric.unit)}</p>
        {metric.meaning && <p className='text-muted-foreground'>{metric.meaning}</p>}
      </div>
      <dl className='divide-y border-y text-[0.9375rem]'>
        <Line term='Formula'>
          {m.bottom ? (
            <span className='inline-grid'>
              <span className='border-b border-foreground pb-1'>{partWords(m.top, meta.tables)}</span>
              <span className='pt-1'>{partWords(m.bottom, meta.tables)}</span>
            </span>
          ) : partWords(m.top, meta.tables)}
        </Line>
        {m.bottom && (
          <Line term='Figures'>
            <span className='figures'>{raw(reply.top.all[0], m.topScale, money(m.top))} ÷ {raw(reply.bottom!.all[0], m.bottomScale, money(m.bottom))} = {show(value, metric.unit)}</span>
          </Line>
        )}
        <Line term='Dates'>{showRange(view.range)} ({count(rangeLength(view.range), 'day')}, {meta.timeZone.replaceAll('_', ' ')} time)</Line>
        <Line term='Filters'>
          {m.top.filters.length || m.bottom?.filters.length ? (
            <ul>
              {[...m.top.filters.map((f) => ({ f, t: m.top.tableId })), ...(m.bottom?.filters ?? []).map((f) => ({ f, t: m.bottom!.tableId }))]
                .map(({ f, t }) => `${columnById(meta.tables.find((x) => x.id === t), f.column)?.name} ${f.not ? 'is not' : 'is'} ${f.values.map(showKey).join(' or ')}`)
                .filter((s, i, l) => l.indexOf(s) === i)
                .map((s) => <li key={s}>{s}</li>)}
            </ul>
          ) : 'None'}
          {m.missing.length > 0 && <p className='text-muted-foreground'>Not filtered by {m.missing.join(', ')}: this table doesn’t have it.</p>}
        </Line>
      </dl>
      {store.mode === 'shared' ? (
        <p className='text-muted-foreground'>Computed from {count(rows, 'row')}. This link doesn’t show the rows themselves.</p>
      ) : table ? (
        <section>
          <div className='mb-2 flex items-baseline gap-4'>
            <h3 className='font-semibold'>Rows behind it</h3>
            {m.bottom && (['top', 'bottom'] as const).map((s) => (
              <button key={s} aria-pressed={side === s} onClick={() => setSide(s)} className={cn('border-b-2 text-sm', side === s ? 'border-foreground' : 'border-transparent text-muted-foreground')}>
                {s === 'top' ? 'Above the line' : 'Below the line'}
              </button>
            ))}
          </div>
          <RowsTable dense lead={part.column} table={table} range={view.range} filters={part.filters} />
        </section>
      ) : null}
      <Button variant='outline' size='sm' onClick={() => push({ ...view, type: 'explain' })}>Explain the change</Button>
    </div>
  );
}
const Line = ({ term, children }: { term: string; children: ReactNode }) => (
  <div className='grid grid-cols-[5rem_1fr] gap-3 py-2'>
    <dt className='text-muted-foreground'>{term}</dt>
    <dd>{children}</dd>
  </div>
);
