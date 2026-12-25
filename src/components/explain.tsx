import { useQueries } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { MapPinIcon } from 'lucide-react';
import { useMemo, useState, type RefObject } from 'react';
import type { TotalsReply } from '~/client/ask';
import { useChanges } from '~/client/changes';
import { useTime } from '~/client/time';
import { useCan, useMetric, useWorkspace } from '~/client/workspace';
import { compareRange, parseDay, isoDay, rangeLength, showDay, showRange, type Compare } from '~/core/dates';
import { explain, ratioWords, sentence, showUnitChange, showUnits } from '~/core/explain';
import { show, showPercentChange } from '~/core/format';
import { basesOf, dataStart, splitsOf } from '~/core/metrics';
import type { Filter } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { cn } from '~/lib/utils';
import { Waterfall } from './chart/waterfall';
import { FilterChips, withFilter } from './filters';
import { Num, usePanel, type ExplainView } from './panel';

export function Explain({ view, heading }: { view: ExplainView; heading: RefObject<HTMLHeadingElement | null> }) {
  const { store, meta, version, allowed } = useWorkspace();
  const may = (name: string) => allowed === null || allowed.some((a) => a.toLowerCase() === name.toLowerCase());
  const time = useTime();
  const { push, note } = usePanel();
  const canNote = useCan('editor');
  const metric = useMetric(view.metricId);
  const [filters, setFilters] = useState<Filter[]>(view.filters);
  const [picked, setPicked] = useState<string | null>(null);
  const [compare, setCompare] = useState<Compare>(view.compare ?? (time.compare.kind === 'range' ? { kind: 'previous' } : time.compare));
  const { range } = view;
  const before = compareRange(range, compare);
  const ranges = [range, before];

  // Splitting by a category that is already down to 1 value says nothing.
  const splits = useMemo(() => {
    const fixed = new Set(filters.filter((f) => !f.not && f.values.length === 1).map((f) => f.column.toLowerCase()));
    const open = (s: string) => allowed === null || s === view.chart?.split || allowed.some((a) => a.toLowerCase() === s.toLowerCase());
    return metric ? splitsOf(meta, metric).filter((s) => !fixed.has(s.toLowerCase()) && open(s)) : [];
  }, [meta, metric, filters, allowed, view.chart?.split]);
  const answers = useQueries({
    queries: [null, ...splits].map((split) => ({
      queryKey: ['ask', store.mode, meta.id, version, 'explain', metric?.def, view.chart?.id ?? '', view.metricId, split, filters, ranges],
      queryFn: () => store.ask({ chart: view.chart ?? null, metricId: view.metricId, split, filters, q: 'totals', ranges }) as Promise<TotalsReply>,
      staleTime: Infinity,
      retry: false
    }))
  });
  const done = answers.every((a) => !a.isPending);
  const whole = answers[0].data;
  const total = whole && explain(whole.measure, whole.top, whole.bottom);
  const found = splits
    .flatMap((split, i) => {
      const d = answers[i + 1].data;
      const x = d && explain(d.measure, d.top, d.bottom);
      return x && d ? [{ split, x, measure: d.measure }] : [];
    })
    .sort((a, b) => b.x.focus - a.x.focus || splits.indexOf(a.split) - splits.indexOf(b.split));
  const best = found.find((f) => f.split === picked) ?? found[0];

  const others = useMemo(() => {
    const own = new Set(metric ? [metric.id, ...(metric.def.kind === 'ratio' ? [metric.def.top, metric.def.bottom] : [])] : []);
    return meta.metrics.filter((m) => m.followed && !own.has(m.id)).slice(0, 8);
  }, [meta, metric]);
  const also = useChanges(others, [range, before], filters, 3, store.mode !== 'shared');
  const notes = meta.notes.filter((n) => n.from <= range.to && n.to >= range.from);

  if (!metric) return <p>This metric no longer exists.</p>;
  const error = answers[0].error;
  const start = dataStart(meta, metric);
  const nothing = start === null || before.to < start;
  const days = rangeLength(range);
  const beforeName = compare.kind === 'year' ? 'the same days a year before' : compare.kind === 'range' ? showRange(before) : days < 7 ? 'the same days the week before' : 'the period before';

  return (
    <div className='space-y-5'>
      <div>
        <h2 ref={heading} tabIndex={-1} className='text-xl leading-7 font-semibold outline-none'>
          {metric.name}, {showRange(range)}
        </h2>
        <div className='mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground'>
          <label htmlFor='explain-compare'>Compared with</label>
          <NativeSelect id='explain-compare' size='sm' value={compare.kind} onChange={(e) => setCompare(e.target.value === 'range' ? { kind: 'range', ...compareRange(range, { kind: 'previous' }) } : { kind: e.target.value as 'previous' | 'year' })}>
            <NativeSelectOption value='previous'>{days < 7 ? 'Same days the week before' : 'Period before'}</NativeSelectOption>
            <NativeSelectOption value='year'>Same days a year before</NativeSelectOption>
            <NativeSelectOption value='range'>Dates I choose</NativeSelectOption>
          </NativeSelect>
          {compare.kind === 'range' ? (
            <span className='flex items-center gap-1'>
              {(['from', 'to'] as const).map((k) => (
                <Input key={k} type='date' className='h-8 w-36' aria-label={k === 'from' ? 'First day to compare with' : 'Last day to compare with'} value={isoDay(compare[k])}
                  onChange={(e) => {
                    const d = parseDay(e.target.value);
                    if (d !== null) setCompare({ ...compare, [k]: d, ...(k === 'from' && d > compare.to ? { to: d } : k === 'to' && d < compare.from ? { from: d } : {}) });
                  }} />
              ))}
            </span>
          ) : (
            <span>{showRange(before)}</span>
          )}
        </div>
      </div>

      {error ? (
        <div className='space-y-2'>
          <p className='text-destructive'>{(error as Error).message}</p>
          <Button variant='outline' size='sm' onClick={() => answers.forEach((a) => a.refetch())}>Try again</Button>
        </div>
      ) : !done && !total ? (
        <div className='skeleton h-72' role='status' aria-label='Working out what changed' />
      ) : nothing ? (
        <p>There is nothing to compare with.{start !== null && ` The data starts on ${showDay(start)}.`} Pick later days, or choose other dates to compare with.</p>
      ) : !total || !whole ? (
        <p>There is nothing to compare with. One of the 2 periods has no data for this metric.</p>
      ) : (
        <>
          <div>
            <p className='text-[2rem] leading-10 font-semibold' data-testid='total-change'>
              {showUnitChange(whole.measure, total, total.totalUnits)}
              {metric.unit !== 'percent' && <span className='ml-2 text-lg font-normal text-muted-foreground'>{showPercentChange(total.cur, total.prev)}</span>}
            </p>
            {before.from < start && <p className='text-sm'>The data starts on {showDay(start)}, so the earlier period is not complete.</p>}
            <p className='text-muted-foreground'>
              From <Num nested metricId={metric.id} range={before} filters={filters} chart={view.chart}>{showUnits(whole.measure, total, total.prevUnits)}</Num> to{' '}
              <Num nested metricId={metric.id} range={range} filters={filters} chart={view.chart} className='text-foreground'>{showUnits(whole.measure, total, total.curUnits)}</Num>
            </p>
          </div>

          <FilterChips filters={filters} onChange={setFilters} label='Looking inside' />

          {best ? (
            <section aria-label={`Split by ${best.split}`}>
              <div className='mb-2 flex flex-wrap gap-x-4 border-b' role='tablist' aria-label='Split the change by'>
                {found.map((f) => (
                  <button key={f.split} role='tab' aria-selected={f === best} onClick={() => setPicked(f.split)}
                    className={cn('-mb-px border-b-2 py-1.5 text-[0.9375rem]', f === best ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>
                    {f.split}
                  </button>
                ))}
              </div>
              <p className='py-2 text-[1.0625rem] leading-6' data-testid='reason'>{sentence(best.measure, best.x, best.split)}</p>
              <Waterfall measure={best.measure} x={best.x} beforeLabel={showRange(before).replace(/, \d{4}/g, '')} nowLabel={showRange(range).replace(/, \d{4}/g, '')} onPick={may(best.split) ? (key) => setFilters(withFilter(filters, best.split, key)) : undefined} />
              {best.x.folded > 0 && <p className='eyebrow mt-1'>Everything else holds {best.x.folded.toLocaleString('en-US')} smaller groups.</p>}
              {best.x.overlap && <p className='eyebrow mt-1'>One value can appear in several groups, so a last step corrects for counting it twice.</p>}
              {ratioWords(best.measure, best.x, best.split) && <p className='mt-3 border-l-2 border-foreground pl-3 text-[0.9375rem] leading-6'>{ratioWords(best.measure, best.x, best.split)}</p>}
            </section>
          ) : done ? (
            <p className='text-muted-foreground'>{splits.length ? 'No split has data in both periods.' : 'There is no category left to split by.'}</p>
          ) : null}
        </>
      )}

      {(notes.length > 0 || (also.data?.length ?? 0) > 0) && (
        <section>
          <h3 className='border-t pt-3 font-semibold'>On the same days</h3>
          <ul className='mt-1 divide-y'>
            {notes.map((n) => (
              <li key={n.id} className='flex gap-2 py-2'>
                <MapPinIcon className='mt-1 size-4 shrink-0' aria-hidden='true' />
                <span>
                  {n.text}
                  <span className='eyebrow block'>{showRange(n)}{n.author && `, noted by ${n.author}`}</span>
                </span>
              </li>
            ))}
            {also.data?.map((c) => (
              <li key={c.metric.id}>
                <button className='w-full py-2 text-left hover:bg-wash' onClick={() => push({ type: 'explain', metricId: c.metric.id, range, filters, compare })}>
                  <span className='figures'>
                    <b className='font-medium'>{c.metric.name}</b> went from {show(c.x.prev, c.metric.unit)} to {show(c.x.cur, c.metric.unit)}.
                  </span>{' '}
                  {c.split && <span className='text-muted-foreground'>{sentence(c.measure, c.x, c.split)}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <p className='eyebrow'>
        These figures say what accounts for the change against {beforeName}. They are arithmetic, not proof of a cause.
        {whole && whole.measure.missing.length > 0 && ` Not filtered by ${whole.measure.missing.join(', ')}, which ${basesOf(meta, metric).length > 1 ? 'a table' : 'this table'} doesn’t have.`}
      </p>
      {store.mode !== 'shared' && (
        <div className='flex flex-wrap gap-2 pb-2'>
          {canNote && <Button variant='outline' size='sm' onClick={() => note({ from: range.from, to: range.to })}>Pin a note here</Button>}
          <Button variant='outline' size='sm' asChild>
            <Link to='/dashboard/$ws/explore' params={{ ws: meta.id }} search={{ m: metric.id, s: best?.split, from: isoDay(time.range.from), to: isoDay(time.range.to), f: [...(view.chart?.filters ?? []), ...filters] }}>
              Open in Explore
            </Link>
          </Button>
        </div>
      )}
    </div>
  );
}
