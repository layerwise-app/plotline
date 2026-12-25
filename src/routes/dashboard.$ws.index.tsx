import { createFileRoute, Link } from '@tanstack/react-router';
import { useMemo } from 'react';
import { useChanges } from '~/client/changes';
import { useTime } from '~/client/time';
import { useValue } from '~/client/values';
import { dataSpan, useCan, useSeries, useWorkspace } from '~/client/workspace';
import { showDay, showRange, weekStartOf } from '~/core/dates';
import { dataStart } from '~/core/metrics';
import { sentence, showUnits } from '~/core/explain';
import { show, showPercentChange } from '~/core/format';
import type { Chart, Metric } from '~/core/types';
import { unusualRule } from '~/core/unusual';
import { FirstSteps } from '~/components/app/start';
import { ChartPlate, RulerDates, Delta } from '~/components/chart/plate';
import { Spark } from '~/components/chart/shapes';
import { AddFilter, FilterChips } from '~/components/filters';
import { Num, usePanel } from '~/components/panel';
import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/')({
  head: () => seo({ title: 'Overview, Plotline', noindex: true }),
  component: Overview
});

function Overview() {
  const { meta } = useWorkspace();
  if (!dataSpan(meta) || !meta.metrics.length) return <FirstSteps />;
  return <Filled />;
}

function Filled() {
  const { meta, filters, setFilters } = useWorkspace();
  const { m } = Route.useSearch();
  const { open, note } = usePanel();
  const { range } = useTime();
  const canNote = useCan('editor');
  const followed = useMemo(() => {
    const l = meta.metrics.filter((x) => x.followed);
    return l.length ? l : meta.metrics.slice(0, 6);
  }, [meta.metrics]);
  const main = meta.metrics.find((x) => x.id === m) ?? followed[0];
  const span = dataSpan(meta)!;
  // The last week that is over, by the workspace's own first weekday.
  const end = weekStartOf(span.whole + 1, meta.weekStart) - 1;
  const week = { from: end - 6, to: end };
  const before = { from: end - 13, to: end - 7 };
  const watched = useMemo(() => (followed.includes(main) ? followed : [main, ...followed]), [followed, main]);
  const changes = useChanges(watched, [week, before], filters, 5);
  const lead = useChanges([main], [week, before], filters, 1);
  const top = lead.data?.[0]?.metric.id === main.id ? lead.data[0] : null;
  const start = dataStart(meta, main);
  const first = start === null || start > before.from;
  const steady = lead.isSuccess && !lead.isPlaceholderData && !top;
  const chart: Chart = { id: `main-${main.id}`, title: main.name, type: 'line', metricIds: [main.id], split: null, filters: [], grain: 'auto', w: 6, h: 2 };
  const notes = meta.notes.filter((n) => n.from <= range.to && n.to >= range.from);

  return (
    <div>
      <header className='mb-6 flex flex-wrap items-end justify-between gap-x-8 gap-y-3'>
        <div className='min-h-[6.25rem] max-w-3xl' data-testid='lead'>
          {!first && <p className='figures mb-1'><b className='font-medium'>{showRange(week)}</b> <span className='text-muted-foreground'>against the week before</span></p>}
          <h1 className='text-[1.75rem] leading-9 font-semibold sm:text-[2.125rem] sm:leading-[2.625rem]'>
            {top ? `${main.name} ${top.x.totalUnits < 0 ? 'fell' : 'rose'} ${top.x.prev ? showPercentChange(top.x.cur, top.x.prev).slice(1) : ''} last week, to ${showUnits(top.measure, top.x, top.x.curUnits)}` : first ? `${main.name}, week by week` : steady ? `${main.name} held steady last week` : <span className='block h-10 w-80 max-w-full bg-muted' />}
          </h1>
          {top && (
            <p className='mt-1.5 text-lg leading-7'>
              {top.split && <span>{sentence(top.measure, top.x, top.split)} </span>}
              <button className='opens text-now' onClick={() => open({ type: 'explain', metricId: main.id, range: week, filters, compare: { kind: 'previous' } })}>See what changed</button>
            </p>
          )}
          {first && start !== null && <p className='mt-1.5 text-lg text-muted-foreground'>The data starts on {showDay(start)}. Once there are 2 full weeks, this page says what changed.</p>}
          {steady && !first && <p className='mt-1.5 text-lg text-muted-foreground'>The change from the week before is under 3%.</p>}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <FilterChips filters={filters} onChange={setFilters} />
          <AddFilter filters={filters} onChange={setFilters} />
        </div>
      </header>

      <ChartPlate chart={chart} heading='h2' height={380} dated />
      <Rule />

      <div className='mt-12 grid gap-x-12 gap-y-12 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]'>
        <section>
          <div className='flex items-baseline justify-between'>
            <h2 className='text-[1.0625rem] font-semibold'>Metrics you follow</h2>
            <Link to='/dashboard/$ws/data' params={{ ws: meta.id }} search={{ tab: 'metrics' }} className='text-sm text-muted-foreground underline underline-offset-3 hover:text-foreground'>Change</Link>
          </div>
          <div className='border-b border-foreground pb-1.5'><RulerDates /></div>
          <table className='figures w-full text-[0.9375rem]'>
            <thead className='sr-only'><tr><th>Metric</th><th>Trend</th><th>This period</th><th>Change</th></tr></thead>
            <tbody>{followed.map((x) => <MetricRow key={x.id} metric={x} on={x === main} />)}</tbody>
          </table>
        </section>
        <section>
          <h2 className='text-[1.0625rem] font-semibold'>Largest changes last week</h2>
          <p className='figures border-b border-foreground pb-1.5 text-sm'><b className='font-medium'>{showRange(week)}</b> <span className='text-muted-foreground'>against {showRange(before)}</span></p>
          {changes.isError ? (
            <p className='py-3 text-destructive'>The changes could not be computed. Reload the page to try again.</p>
          ) : !changes.data ? (
            <div className='skeleton h-60' role='status' aria-label='Comparing the last 2 weeks' />
          ) : changes.data.length ? (
            <ol className={cn('divide-y', changes.isPlaceholderData && 'opacity-60')}>
              {changes.data.map((c) => (
                <li key={c.metric.id}>
                  <button className='w-full py-2.5 text-left leading-6 hover:bg-wash' onClick={() => open({ type: 'explain', metricId: c.metric.id, range: week, filters, compare: { kind: 'previous' } })}>
                    <b className='font-medium'>
                      {c.metric.name} {c.x.totalUnits < 0 ? 'fell' : 'rose'} from {show(c.x.prev, c.metric.unit)} to {show(c.x.cur, c.metric.unit)}.
                    </b>{' '}
                    <span className='text-muted-foreground'>{c.split && sentence(c.measure, c.x, c.split)}</span>
                  </button>
                </li>
              ))}
            </ol>
          ) : <p className='py-3 text-muted-foreground'>{first ? 'There is no earlier week to compare with yet.' : 'Nothing moved by more than 3%.'}</p>}
        </section>
      </div>

      <section className='mt-12'>
        <div className='flex items-baseline justify-between border-b border-foreground pb-1.5'>
          <h2 className='text-[1.0625rem] font-semibold'>Notes in this period</h2>
          {canNote && <Button variant='ghost' size='sm' onClick={() => note({ from: range.to, to: range.to })}>Pin a note</Button>}
        </div>
        {notes.length ? (
          <ul className='divide-y'>
            {notes.map((n) => (
              <li key={n.id} className='grid gap-x-6 py-2.5 sm:grid-cols-[11rem_1fr_auto]'>
                <span className='figures text-muted-foreground'>{n.from === n.to ? showDay(n.from) : showRange(n)}</span>
                <button className='text-left hover:underline' onClick={() => note(n)}>{n.text}</button>
                <span className='eyebrow'>{n.author}</span>
              </li>
            ))}
          </ul>
        ) : <p className='py-3 text-muted-foreground'>No notes yet for these days. Pin one so the next reader knows what happened.</p>}
      </section>
    </div>
  );
}

function MetricRow({ metric, on }: { metric: Metric; on: boolean }) {
  const { meta, filters } = useWorkspace();
  const { range } = useTime();
  const { series } = useSeries({ metricId: metric.id });
  const v = useValue(series, { metricId: metric.id });
  return (
    <tr className={cn('border-b', on && 'bg-wash')}>
      <th scope='row' className='py-1 pl-2 text-left font-normal'>
        <Link to='/dashboard/$ws' params={{ ws: meta.id }} search={(p) => ({ ...p, m: metric.id })} resetScroll={false} aria-current={on ? 'true' : undefined} title={metric.meaning} className={cn('flex min-h-9 items-center hover:underline', on && 'font-medium')}>{metric.name}</Link>
      </th>
      <td className='hidden w-36 min-[480px]:table-cell'>{series && <Spark series={series} keys={series.keys} />}</td>
      <td className={cn('py-1 pr-1 pl-3 text-right font-medium', v.stale && 'opacity-60')}><Num metricId={metric.id} range={range} filters={filters}>{show(v.now, metric.unit)}</Num></td>
      <td className='w-20 py-1 pr-2 text-right'><Delta metric={metric} now={v.now} then={v.then} /></td>
    </tr>
  );
}

function Rule() {
  return (
    <details className='mt-1 text-sm text-muted-foreground'>
      <summary className='eyebrow w-fit'>Click a point or drag across days to explain them. <span aria-hidden='true' className='mx-0.5 inline-block size-2.5 rounded-full border-[1.5px] border-foreground align-[-1px]' /> marks an unusual day. How is that decided?</summary>
      <p className='mt-1 max-w-3xl'>{unusualRule[0]} {unusualRule[1]}</p>
    </details>
  );
}
