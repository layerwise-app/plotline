import { memo, useMemo, useRef, type KeyboardEvent, type PointerEvent } from 'react';
import { useTime, useTimeStore } from '~/client/time';
import { useSeries, useWorkspace } from '~/client/workspace';
import { bins, isoDay, monthStartOf, nextMonth, parseDay, rangeLength, showDay, showRange, weekStartOf, ymd, type Compare, type Range } from '~/core/dates';
import { sumOfKeys } from '~/core/metrics';
import { Input } from '~/components/ui/input';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';
import { useWidth } from './chart/scale';

const presets = [
  { label: '1 week', days: 7 }, { label: '4 weeks', days: 28 }, { label: '8 weeks', days: 56 }, { label: '13 weeks', days: 91 }, { label: '26 weeks', days: 182 }, { label: '52 weeks', days: 364 }
];
type Drag = { part: 'pan' | 'from' | 'to'; x: number; range: Range };

/**
 * The time ruler: every day of the data, edge to edge, along the bottom of the
 * page. The cobalt window is the period in use and the gray one is what it is
 * compared with. Moving the window moves every chart.
 */
export function Ruler({ metricId, inline }: { metricId?: string; inline?: boolean }) {
  const [box, width] = useWidth();
  const time = useTime();
  const store = useTimeStore();
  return (
    <section aria-label='Time ruler' className={inline ? 'border-t-2 border-foreground bg-background' : 'fixed inset-x-0 bottom-0 z-20 h-(--ruler) border-t-2 border-foreground bg-background pb-[env(safe-area-inset-bottom)]'}>
      <div className={`mx-auto flex h-full max-w-[1520px] flex-col-reverse justify-end gap-x-5 ${inline ? '' : 'px-4 sm:px-6'} md:flex-row md:justify-start`}>
        <div className='flex shrink-0 items-center gap-2 pb-1 md:w-[23.5rem] md:flex-wrap md:content-center md:gap-y-1 md:pb-0'>
          <DateButton />
          <NativeSelect size='sm' aria-label='Compare with' className='hidden w-44 min-[360px]:block' value={time.compare.kind} onChange={(e) => {
            const kind = e.target.value as Compare['kind'];
            store.set({ compare: kind === 'range' ? { kind, ...time.before } : { kind } });
          }}>
            <NativeSelectOption value='previous'>vs. period before</NativeSelectOption>
            <NativeSelectOption value='year'>vs. a year before</NativeSelectOption>
            <NativeSelectOption value='range'>vs. chosen dates</NativeSelectOption>
          </NativeSelect>
          <NativeSelect size='sm' aria-label='Step' className='hidden md:block' value={time.grain} onChange={(e) => store.set({ grain: e.target.value as typeof time.grain })}>
            <NativeSelectOption value='auto'>Auto step</NativeSelectOption>
            <NativeSelectOption value='day'>By day</NativeSelectOption>
            <NativeSelectOption value='week'>By week</NativeSelectOption>
            <NativeSelectOption value='month'>By month</NativeSelectOption>
          </NativeSelect>
        </div>
        <div ref={box} className='h-13 min-w-0 md:h-full md:grow'>{width > 0 && <Scale width={width} metricId={metricId} />}</div>
      </div>
    </section>
  );
}

function DateButton() {
  const time = useTime();
  const store = useTimeStore();
  const len = rangeLength(time.range);
  const end = time.last;
  const field = (r: Range, set: (r: Range) => void, name: string) => (
    <div className='grid grid-cols-2 gap-2'>
      {(['from', 'to'] as const).map((k) => (
        <label key={k} className='grid gap-1 text-sm text-muted-foreground'>
          {k === 'from' ? 'First day' : 'Last day'}
          <Input type='date' className='h-9' aria-label={`${name}, ${k === 'from' ? 'first day' : 'last day'}`} min={isoDay(time.first)} max={isoDay(time.last)} value={isoDay(r[k])} onChange={(e) => {
            const d = parseDay(e.target.value);
            if (d === null) return;
            set(k === 'from' ? { from: d, to: Math.max(d, r.to) } : { from: Math.min(d, r.from), to: d });
          }} />
        </label>
      ))}
    </div>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button data-shortcut='dates' className='opens figures min-h-9 grow text-left text-[1.0625rem] leading-5 font-semibold text-now md:w-full md:grow-0'>{showRange(time.range)}</button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-80'>
        <div className='grid grid-cols-3 gap-1.5'>
          {presets.filter((p) => p.days <= time.last - time.first + 1).map((p) => (
            <button key={p.days} aria-pressed={len === p.days} className='h-9 rounded-sm border border-input text-sm hover:border-foreground aria-pressed:border-now aria-pressed:bg-wash' onClick={() => {
              const to = Math.max(time.range.to, time.first + p.days - 1);
              store.set({ range: { from: to - p.days + 1, to: Math.min(to, end) } });
            }}>{p.label}</button>
          ))}
        </div>
        {field(time.range, (range) => store.set({ range }), 'This period')}
        {time.compare.kind === 'range' && (
          <div className='border-t pt-3'>
            <p className='mb-2 text-sm font-medium'>Compared with</p>
            {field(time.compare, (r) => store.set({ compare: { kind: 'range', ...r } }), 'Compared with')}
          </div>
        )}
        {time.compare.kind !== 'range' && <p className='text-sm text-muted-foreground'>Compared with {showRange(time.before)}.{time.compare.kind === 'year' && ' That is 52 weeks earlier, so weekdays match.'}</p>}
      </PopoverContent>
    </Popover>
  );
}

function Scale({ width, metricId }: { width: number; metricId?: string }) {
  const time = useTime();
  const store = useTimeStore();
  const drag = useRef<Drag | null>(null);
  const { first, last, range, before } = time;
  const days = last - first + 1;
  const px = width / days;
  const x = (d: number) => (d - first) * px;
  const H = width < 700 ? 52 : 86;

  const start = (part: Drag['part']) => (e: PointerEvent<SVGElement>) => {
    if (e.button) return;
    e.stopPropagation();
    (e.currentTarget as SVGElement).setPointerCapture(e.pointerId);
    drag.current = { part, x: e.clientX, range };
    store.dragging = true;
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const by = Math.round((e.clientX - d.x) / px);
    const r = d.range;
    store.set({
      range: d.part === 'pan' ? { from: r.from + by, to: r.to + by } : d.part === 'from' ? { from: Math.max(first, Math.min(r.to, r.from + by)), to: r.to } : { from: r.from, to: Math.min(last, Math.max(r.from, r.to + by)) }
    });
  };
  const end = () => {
    drag.current = null;
    store.dragging = false;
  };
  const jump = (e: PointerEvent<SVGRectElement>) => {
    const at = first + (e.clientX - e.currentTarget.getBoundingClientRect().left) / px;
    const len = rangeLength(range);
    const from = Math.round(at - len / 2);
    store.set({ range: { from, to: from + len - 1 } });
  };
  const key = (part: Drag['part']) => (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageDown: -28, PageUp: 28 }[e.key];
    if (!step) return;
    e.preventDefault();
    const by = step * (e.shiftKey ? 7 : 1);
    const r = range;
    store.set({ range: part === 'pan' ? { from: r.from + by, to: r.to + by } : part === 'from' ? { from: Math.min(r.to, Math.max(first, r.from + by)), to: r.to } : { from: r.from, to: Math.max(r.from, Math.min(last, r.to + by)) } });
  };
  const [a, b] = [x(range.from), x(range.to + 1)];
  const [pa, pb] = [Math.max(0, x(before.from)), Math.min(width, x(before.to + 1))];
  const slider = (part: Drag['part'], label: string, value: number) => ({
    role: 'slider', tabIndex: 0, 'aria-label': label, 'aria-valuemin': first, 'aria-valuemax': last, 'aria-valuenow': value,
    'aria-valuetext': part === 'pan' ? showRange(range) : showDay(value), onKeyDown: key(part), onPointerDown: start(part), onPointerMove: move, onPointerUp: end, onPointerCancel: end
  });
  return (
    <svg width={width} height={H} className='plot block touch-none overflow-visible select-none' data-ruler>
      <rect width={width} height={H} fill='transparent' onPointerDown={jump} />
      <Ticks width={width} height={H} first={first} last={last} metricId={metricId} />
      {pb > pa && <path d={`M${pa} ${H - 11}V${H - 5}H${pb}V${H - 11}`} fill='none' stroke='var(--before)' strokeWidth={2} pointerEvents='none' />}
      <g>
        <rect {...slider('pan', 'Period. Arrow keys move it by a day, with Shift by a week', range.from)} data-window x={a} width={Math.max(4, b - a)} y={0} height={H - 4} fill='var(--now)' fillOpacity={0.13} className='cursor-grab active:cursor-grabbing' />
        <path d={`M${a} 0V${H - 4}H${b}V0`} fill='none' stroke='var(--now)' strokeWidth={2} pointerEvents='none' />
        {(['from', 'to'] as const).map((k) => {
          const at = k === 'from' ? a : b;
          return (
            <g key={k}>
              <rect x={at - 3.5} y={H / 2 - 13} width={7} height={22} rx={2} fill='var(--now)' pointerEvents='none' />
              <rect {...slider(k, k === 'from' ? 'First day' : 'Last day', range[k])} x={k === 'from' ? at - 20 : at - 4} y={0} width={24} height={H} fill='transparent' className='cursor-ew-resize' />
            </g>
          );
        })}
      </g>
    </svg>
  );
}

/** The printed part of the ruler. It never changes while the window moves. */
const Ticks = memo(function Ticks({ width, height, first, last, metricId }: { width: number; height: number; first: number; last: number; metricId?: string }) {
  const { meta } = useWorkspace();
  const px = width / (last - first + 1);
  const x = (d: number) => (d - first) * px;
  const weeks: number[] = [];
  if (px * 7 > 4) for (let d = weekStartOf(first, meta.weekStart) + 7; d <= last; d += 7) weeks.push(d);
  const months: number[] = [];
  for (let m = monthStartOf(first); m <= last; m = nextMonth(m)) if (m >= first) months.push(m);
  const every = [1, 2, 3, 6, 12].find((k) => px * 30.4 * k > 32) ?? 12;
  return (
    <g pointerEvents='none'>
      <path d={weeks.map((d) => `M${x(d).toFixed(1)} 0v5`).join('')} stroke='var(--before)' />
      {months.map((d) => {
        const { m, y } = ymd(d);
        const named = (m - 1) % every === 0;
        return (
          <g key={d}>
            <line x1={x(d)} x2={x(d)} y1={0} y2={named ? 14 : 9} stroke='var(--foreground)' />
            {named && x(d) < width - 24 && <text x={x(d) + 4} y={15} className={m === 1 ? 'strong' : ''}>{m === 1 ? y : showDay(d, 'month')}</text>}
          </g>
        );
      })}
      {metricId && <RulerLine metricId={metricId} width={width} height={height} first={first} last={last} />}
      {meta.notes.filter((n) => n.to >= first && n.from <= last).map((n) => (
        <circle key={n.id} cx={x((n.from + n.to + 1) / 2)} cy={height - 8} r={2.5} fill='var(--foreground)' />
      ))}
    </g>
  );
});
function RulerLine({ metricId, width, height, first, last }: { metricId: string; width: number; height: number; first: number; last: number }) {
  const { meta, store } = useWorkspace();
  // A shared link only answers for its own charts, so the ruler borrows one.
  const chart = store.mode === 'shared' ? meta.dashboards[0].charts.find((c) => c.metricIds.includes(metricId)) : null;
  const { series } = useSeries({ metricId, filters: [], chart });
  const d = useMemo(() => {
    if (!series?.days) return '';
    const list = bins({ from: first, to: last }, 'week', meta.weekStart).filter((b) => b.whole).map((b) => ({ x: ((b.from + 3.5 - first) / (last - first + 1)) * width, v: sumOfKeys(series, series.keys, b) }));
    const max = Math.max(1e-9, ...list.map((p) => p.v ?? 0));
    const [top, bottom] = [22, height - 14];
    return list.map((p, i) => (p.v === null ? '' : `${i && list[i - 1].v !== null ? 'L' : 'M'}${p.x.toFixed(1)} ${(bottom - (p.v / max) * (bottom - top)).toFixed(1)}`)).join('');
  }, [series, width, height, first, last, meta.weekStart]);
  return <path d={d} fill='none' stroke='var(--foreground)' strokeOpacity={0.55} strokeWidth={1.25} />;
}
