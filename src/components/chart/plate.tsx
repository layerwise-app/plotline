import { Link } from '@tanstack/react-router';
import { MoreHorizontalIcon, TableIcon, ChartSplineIcon } from 'lucide-react';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { grainOf, useTime } from '~/client/time';
import { splitGrid, timeGrid, useValue, type Grid } from '~/client/values';
import { isDistinctSeries, partialTest, useCan, useHours, useMetric, useSeries, useWorkspace } from '~/client/workspace';
import { showRange, weekdayNames, type Range } from '~/core/dates';
import { show, showChange, showKey, showPercentChange, tone } from '~/core/format';
import { autoType, basesOf, rankKeys, sumBefore, sumOfKeys, type Series } from '~/core/metrics';
import { REST, type Chart, type ChartType, type Metric } from '~/core/types';
import { Button } from '~/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { cn } from '~/lib/utils';
import { withFilter } from '../filters';
import { Num, usePanel } from '../panel';
import { download, downloadCsv, fileName, sheetSvg, toPng } from './export';
import { useWidth } from './scale';
import { Funnel, Heat, heatCells, RankBars, Spark } from './shapes';
import { TimeChart } from './time-chart';

export const chartTypeNames: Record<ChartType | 'auto', string> = {
  auto: 'Let Plotline choose', line: 'Line', bars: 'Bars', stacked: 'Stacked bars', multiples: 'Small multiples', funnel: 'Funnel', heat: 'Weekday and hour grid', table: 'Table'
};

/** A change, with its direction as a shape. Only a change for the worse gets color. */
export function Delta({ metric, now, then, points }: { metric: Metric; now: number | null; then: number | null; points?: boolean }) {
  if (now === null || then === null) return <span className='text-muted-foreground'>–</span>;
  const t = tone(metric, now - then);
  const text = points || metric.unit === 'percent' || then === 0 ? showChange(now - then, metric.unit) : showPercentChange(now, then);
  return (
    <span className={cn('figures whitespace-nowrap', t === 'bad' && 'text-destructive')}>
      {text}
      {t !== 'flat' && <span className='sr-only'>{t === 'bad' ? ', worse' : ', better'}</span>}
    </span>
  );
}

/** The ruler's dates, in its cobalt, for places that also show other dates. */
export function RulerDates() {
  const { range, before } = useTime();
  return <p className='figures text-sm'><b className='font-medium text-now'>{showRange(range)}</b> <span className='text-muted-foreground'>against {showRange(before)}</span></p>;
}

type Props = {
  chart: Chart;
  height?: number;
  /** Extra items in the menu, such as Edit and Remove. */
  menu?: ReactNode;
  handle?: ReactNode;
  heading?: 'h2' | 'h3';
  bare?: boolean;
  /** Says which dates the chart covers, under its title. */
  dated?: boolean;
  big?: boolean;
};

export function ChartPlate({ chart, height: wanted, menu, handle, heading: H = 'h3', bare, dated, big }: Props) {
  const { meta, filters, store } = useWorkspace();
  const time = useTime();
  const metric = useMetric(chart.metricIds[0]);
  const canNote = useCan('editor');
  const { open, note, stack } = usePanel();
  const view = stack[stack.length - 1];
  const subject = { metricId: chart.metricIds[0], split: chart.split, chart };
  const main = useSeries(subject);
  // The headline number never depends on the split.
  const whole = useSeries({ ...subject, split: null });
  const value = useValue(whole.series, subject);
  const [box, width] = useWidth();
  const area = useRef<HTMLDivElement | null>(null);
  const [asTable, setAsTable] = useState(false);
  const partial = useMemo(() => partialTest(meta, metric), [meta, metric]);
  const notes = useMemo(() => meta.notes, [meta.notes]);

  if (!metric) return <Problem title={chart.title} text='This chart’s metric no longer exists.' menu={menu} />;
  const { series } = main;
  const error = main.error ?? whole.error;
  const groups = series ? series.keys.length : 0;
  const type: ChartType = chart.type === 'auto' ? autoType(metric, chart.metricIds.length, chart.split, groups) : chart.type;
  const distinct = series !== null && isDistinctSeries(series);
  const grain = distinct ? 'day' : grainOf(time, chart.grain);
  const height = wanted ?? (chart.h === 2 ? 500 : 230);
  const title = chart.title || (chart.split ? `${metric.name} by ${chart.split.toLowerCase()}` : metric.name);
  const dates = showRange(time.range);
  const tables = [...new Set(basesOf(meta, metric).map((b) => meta.tables.find((t) => t.id === b.tableId)?.name))].join(', ');
  const source = `${tables}, ${meta.name}`;
  const explain = (range: Range, key?: string) =>
    open({ type: 'explain', metricId: metric.id, range, chart: chart, filters: key !== undefined && chart.split && key !== REST ? withFilter(filters, chart.split, key) : filters });
  const missing = whole.series?.measure.missing ?? [];

  const common = series && {
    series, metric, weekStart: meta.weekStart, notes, partial, splitName: chart.split, label: `${title}, ${dates}`, grain: distinct ? ('day' as const) : chart.grain,
    onExplain: explain, onNote: canNote ? (r: Range) => note(r) : undefined, onOpenNote: note, focus: view?.type === 'explain' ? view.range : null
  };
  const grid = (): Grid => {
    if (!series) return [];
    if (type === 'table' || (type === 'bars' && chart.split)) return chart.split ? splitGrid(series, metric, chart.split, time.range, time.before) : timeGrid(series, metric, time, grain, meta.weekStart, partial);
    return timeGrid(series, metric, time, grain, meta.weekStart, partial);
  };

  let body: ReactNode = null;
  if (error) body = <Problem text={error.message} retry={() => (main.retry(), whole.retry())} height={height} />;
  else if (!series || !width) body = <div className='skeleton' style={{ height }} role='status' aria-label={`Loading ${title}`} />;
  else if (!series.days) body = <Empty height={height} />;
  else if (asTable || type === 'table') {
    if (type === 'funnel') body = <FunnelChart chart={chart} width={width} table />;
    else if (type === 'heat') body = <HeatChart chart={chart} metric={metric} width={width} table label={title} />;
    else if (type === 'table' && chart.split && !asTable) body = <SplitTable series={series} metric={metric} split={chart.split} wide={width > 420} onPick={(k) => explain(time.range, k)} />;
    else body = <GridTable grid={grid()} metric={metric} height={height} title={title} />;
  } else if (type === 'funnel') body = <FunnelChart chart={chart} width={width} />;
  else if (type === 'heat') body = <HeatChart tall={big} chart={chart} metric={metric} width={width} label={`${title}, ${dates}`} />;
  else if (type === 'bars' && chart.split) body = <RankBars series={series} metric={metric} width={width} label={`${title}, ${dates}`} onPick={(k) => explain(time.range, k)} />;
  else if (type === 'multiples' && chart.split) body = <Multiples {...common!} width={width} height={height} />;
  else body = <TimeChart {...common!} width={width} height={height} mark={type === 'bars' || type === 'stacked' ? type : 'line'} />;

  const save = async (kind: 'png' | 'svg') => {
    try {
      const s = await sheetSvg(area.current!, { title, dates, source }, grid());
      download(fileName(title, dates, kind), kind === 'svg' ? new Blob([s.svg], { type: 'image/svg+xml' }) : await toPng(s.svg, s.width, s.height));
    } catch (e) {
      toast.error(`The picture could not be saved. ${(e as Error).message}`);
    }
  };

  return (
    <figure className='flex min-w-0 flex-col' data-chart={chart.id}>
      <figcaption className='mb-2 flex items-start gap-2'>
        {handle}
        <div className='min-w-0 grow'>
          <div className='flex flex-wrap items-baseline gap-x-3'>
            <H className={cn('font-semibold', big ? 'text-[1.75rem] leading-9' : 'text-[1.0625rem] leading-6')}>{title}</H>
            {type !== 'funnel' && !bare && (
              <span className={cn('figures', value.stale && 'opacity-60')}>
                <Num metricId={metric.id} range={time.range} filters={filters} chart={chart} className={big ? 'text-xl' : ''}>{show(value.now, metric.unit)}</Num>{' '}
                <span className='text-sm'><Delta metric={metric} now={value.now} then={value.then} /></span>
              </span>
            )}
          </div>
          {!bare && missing.length > 0 && <p className='eyebrow'>Not filtered by {missing.join(', ')}: {tables} doesn’t have it.</p>}
        </div>
        <span className='-mt-1 -mr-2 flex shrink-0'>
          <Button variant='ghost' size='icon-sm' aria-pressed={asTable} aria-label={asTable ? `Show ${title} as a chart` : `Show ${title} as a table`} title={asTable ? 'Chart' : 'Table'} onClick={() => setAsTable(!asTable)} data-table-toggle>
            {asTable ? <ChartSplineIcon /> : <TableIcon />}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant='ghost' size='icon-sm' aria-label={`More for ${title}`}><MoreHorizontalIcon /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align='end' className='w-52'>
              <DropdownMenuItem onSelect={() => explain(time.range)}>Explain this period</DropdownMenuItem>
              {store.mode !== 'shared' && (
                <DropdownMenuItem asChild>
                  <Link to='/dashboard/$ws/explore' params={{ ws: meta.id }} search={(p) => ({ ...p, m: metric.id, s: chart.split ?? undefined, f: [...filters, ...chart.filters].length ? [...filters, ...chart.filters] : undefined })}>Open in Explore</Link>
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!series} onSelect={() => downloadCsv(fileName(title, dates, 'csv'), [...grid()])}>Save as CSV</DropdownMenuItem>
              <DropdownMenuItem disabled={!series} onSelect={() => void save('png')}>Save as PNG</DropdownMenuItem>
              <DropdownMenuItem disabled={!series} onSelect={() => void save('svg')}>Save as SVG</DropdownMenuItem>
              {menu && <DropdownMenuSeparator />}
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </figcaption>
      {dated && <div className='-mt-2 mb-2'><RulerDates /></div>}
      <div ref={(el) => ((area.current = el), box(el))} data-sheet data-title={title} className='min-w-0' style={{ minHeight: series ? undefined : height }}>{body}</div>
    </figure>
  );
}

function Problem({ title, text, retry, menu, height }: { title?: string; text: string; retry?: () => void; menu?: ReactNode; height?: number }) {
  return (
    <div className='flex flex-col items-start justify-center gap-2 border-y py-4' style={{ minHeight: height && Math.min(height, 200) }} role='alert'>
      {title && <h3 className='font-semibold'>{title}</h3>}
      <p className='text-muted-foreground'>{text}</p>
      <span className='flex gap-2'>
        {retry && <Button size='sm' variant='outline' onClick={retry}>Try again</Button>}
        {menu && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild><Button size='sm' variant='outline'>Fix this chart</Button></DropdownMenuTrigger>
            <DropdownMenuContent>{menu}</DropdownMenuContent>
          </DropdownMenu>
        )}
      </span>
    </div>
  );
}
const Empty = ({ height }: { height: number }) => (
  <div className='flex flex-col items-start justify-center border-y text-muted-foreground' style={{ height: Math.min(height, 200) }}>
    <p>This table has no rows yet. The chart fills in as soon as it does.</p>
  </div>
);

function Multiples(p: Omit<Parameters<typeof TimeChart>[0], 'mark' | 'only' | 'title' | 'top' | 'compact'>) {
  const time = useTime();
  const { shown, rest } = useMemo(() => rankKeys(p.series, 9), [p.series]);
  const cols = Math.max(1, Math.min(3, Math.floor(p.width / 210), shown.length));
  const rows = Math.ceil(shown.length / cols);
  const w = Math.floor((p.width - (cols - 1) * 20) / cols);
  const h = Math.min(230, Math.max(128, (p.height - (rows - 1) * 16) / rows));
  return (
    <div>
      <div className='grid gap-x-5 gap-y-4' style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
        {shown.map((k) => (
          <TimeChart key={k} {...p} width={w} height={h} mark='line' only={k} compact title={`${showKey(k)}  ${show(sumOfKeys(p.series, [k], time.range), p.metric.unit)}`} label={`${showKey(k)}, ${p.label}`} />
        ))}
      </div>
      <p className='eyebrow mt-1'>Each panel has its own scale, so shapes can be compared but heights can’t.{rest.length > 0 && ` ${rest.length} smaller groups are not shown.`}</p>
    </div>
  );
}

function SplitTable({ series, metric, split, onPick, wide }: { series: Series; metric: Metric; split: string; onPick: (k: string) => void; wide: boolean }) {
  const { range, before } = useTime();
  const { shown, rest } = rankKeys(series, 12);
  const rows = [...shown.map((k) => ({ k, keys: [k] })), ...(rest.length ? [{ k: REST, keys: rest }] : [])].map((r) => ({ ...r, now: sumOfKeys(series, r.keys, range), then: sumBefore(series, r.keys, before) }));
  return (
    <table className='figures w-full text-[0.9375rem]'>
      <thead>
        <tr className='border-b border-foreground font-narrow text-sm text-muted-foreground'>
          <th className='py-1.5 text-left font-medium'>{split}</th>
          {wide && <th className='w-32 font-medium'><span className='sr-only'>Trend</span></th>}
          <th className='py-1.5 text-right font-medium'>Now</th>
          <th className='py-1.5 pl-3 text-right font-medium'>Change</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.k} className='border-b hover:bg-wash'>
            <th scope='row' className='py-2 pr-2 text-left font-normal'>
              {r.k === REST ? <span className='text-muted-foreground'>{showKey(r.k)}</span> : <button className='text-left' onClick={() => onPick(r.k)} title='Explain the change'>{showKey(r.k)}</button>}
            </th>
            {wide && <td><Spark series={series} keys={r.keys} /></td>}
            <td className='py-2 text-right'>{show(r.now, metric.unit)}</td>
            <td className='py-2 pl-3 text-right'><Delta metric={metric} now={r.now} then={r.then} /></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function GridTable({ grid, metric, height, title }: { grid: Grid; metric: Metric | null; height?: number; title: string }) {
  const [head, ...rows] = grid;
  if (!head) return null;
  const say = (c: Grid[number][number], k: number) => (c === null ? '–' : typeof c === 'number' ? (metric ? (k && head[k] === 'Change' ? showChange(c, metric.unit) : show(c, metric.unit)) : c.toLocaleString('en-US')) : c);
  return (
    <div className='overflow-auto' style={{ maxHeight: height && Math.max(height, 230) }} tabIndex={0} role='region' aria-label={`${title}, as a table`}>
      <table className='figures w-full text-sm'>
        <caption className='sr-only'>{title}</caption>
        <thead className='sticky top-0 bg-background'>
          <tr className='border-b border-foreground font-narrow text-muted-foreground'>
            {head.map((h, i) => <th key={i} scope='col' className={cn('px-2 py-1.5 font-medium first:pl-0', i && typeof rows[0]?.[i] !== 'string' ? 'text-right' : 'text-left')}>{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className='border-b'>
              {r.map((c, k) => k ? <td key={k} className={cn('px-2 py-1.5', typeof c !== 'string' && 'text-right')}>{say(c, k)}</td> : <th key={k} scope='row' className='py-1.5 pr-2 text-left font-normal whitespace-nowrap'>{say(c, k)}</th>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function FunnelChart({ chart, width, table }: { chart: Chart; width: number; table?: boolean }) {
  return <FunnelSteps key={chart.metricIds.join()} chart={chart} width={width} table={table} />;
}
function FunnelSteps({ chart, width, table }: { chart: Chart; width: number; table?: boolean }) {
  const { meta, filters } = useWorkspace();
  const { open } = usePanel();
  const time = useTime();
  // A funnel's length is fixed while it is mounted (see the key above).
  const steps = chart.metricIds.map((id) => {
    const s = { metricId: id, chart };
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const { series } = useSeries(s);
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const v = useValue(series, s);
    return { metric: meta.metrics.find((m) => m.id === id), now: v.now, then: v.then };
  }).filter((s): s is { metric: Metric; now: number | null; then: number | null } => Boolean(s.metric));
  if (table) return <GridTable title={chart.title} metric={steps[0]?.metric ?? null} grid={[['Step', showRange(time.range), showRange(time.before)], ...steps.map((s) => [s.metric.name, s.now, s.then])]} />;
  return <Funnel steps={steps} width={width} label={`${chart.title}: ${steps.map((s) => `${s.metric.name} ${show(s.now, s.metric.unit)}`).join(', ')}`} onPick={(m) => open({ type: 'explain', metricId: m.id, range: time.range, filters, chart: chart })} />;
}

function HeatChart({ chart, metric, width, label, table, tall }: { chart: Chart; metric: Metric; width: number; label: string; table?: boolean; tall?: boolean }) {
  const { meta } = useWorkspace();
  const { range } = useTime();
  const { reply, error, retry } = useHours({ metricId: metric.id, chart });
  const [read, setRead] = useState('');
  if (error) return <Problem text={error.message} retry={retry} />;
  if (!reply) return <div className='skeleton h-56' role='status' aria-label='Loading' />;
  if (table) {
    const cells = heatCells(reply, range);
    const hours = Array.from({ length: 24 }, (_, h) => h).filter((h) => cells.some((v, i) => i % 24 === h && v !== null));
    return <GridTable title={label} metric={metric} grid={[['Weekday', ...hours.map((h) => `${h}:00`)], ...weekdayNames.map((n, d) => [n, ...hours.map((h) => cells[d * 24 + h])])]} />;
  }
  return (
    <div>
      <Heat tall={tall} reply={reply} metric={metric} width={width} weekStart={meta.weekStart} label={label} onRead={setRead} />
      <p className='eyebrow figures h-5'>{read || 'Darker is higher. Point at a slot to read it.'}</p>
    </div>
  );
}
