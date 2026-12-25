import { memo, useId, useMemo } from 'react';
import { useTime, useView, grainOf } from '~/client/time';
import { binNext, binStart, compareShift, rangeLength, showDay, showRange, type Grain, type Range } from '~/core/dates';
import { show, showAxis, showChange, showKey, showPercentChange } from '~/core/format';
import { points, rankKeys, sumOfKeys, type Point, type Series } from '~/core/metrics';
import { REST, type Metric, type Note } from '~/core/types';
import { unusualDays } from '~/core/unusual';
import { Button } from '~/components/ui/button';
import { NoteButtons } from './note-buttons';
import { Reading, usePointing, type Bin } from './pointer';
import { categoryColor, cut, placeNotes, spread, textWidth, xTicks, yTicks } from './scale';

export type TimeMark = 'line' | 'bars' | 'stacked';
type Props = {
  series: Series;
  metric: Metric;
  width: number;
  height: number;
  mark: TimeMark;
  /** One key for a small multiple; otherwise all keys, split when there are several. */
  only?: string;
  title?: string;
  /** A shared top for small multiples. */
  top?: number;
  grain: Grain | 'auto';
  weekStart: number;
  notes: Note[];
  partial: (day: number) => boolean;
  splitName: string | null;
  label: string;
  compact?: boolean;
  /** The days being explained in the side panel. */
  focus?: Range | null;
  onExplain?: (r: Range, key?: string) => void;
  onNote?: (r: Range) => void;
  onOpenNote?: (n: Note) => void;
};
type Track = { key: string; label: string; color: string; keys: string[]; now: Point[]; then: Point[] | null };

const line = (list: Point[], x: (p: Point) => number, y: (v: number) => number, want: (p: Point) => boolean) => {
  let d = '';
  let pen = false;
  for (const p of list) {
    if (p.value === null || !want(p)) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p.value).toFixed(1)}`;
    pen = true;
  }
  return d;
};

export const TimeChart = memo(function TimeChart(props: Props) {
  const { series, metric, width, height, mark, only, grain: ownGrain, weekStart, partial, compact } = props;
  const time = useTime();
  const view = useView();
  const clip = useId();
  const grain = grainOf(time, ownGrain);
  const unit = metric.unit;
  const split = only === undefined && series.keys.some((k) => k !== '');
  const shift = compareShift(time.range, time.compare);

  const groups = useMemo(() => {
    if (!split) return [{ key: only ?? '', keys: only === undefined ? series.keys : [only], color: 'var(--now)' }];
    const { shown, rest } = rankKeys(series, 6);
    const list = shown.map((k) => ({ key: k, keys: [k], color: categoryColor(k, shown) }));
    return rest.length ? [...list, { key: REST, keys: rest, color: 'var(--cat-rest)' }] : list;
  }, [series, split, only]);

  // Whole weeks and months are drawn even when the range cuts them.
  const drawn: Range = { from: binStart(Math.floor(view.from), grain, weekStart), to: binNext(binStart(Math.ceil(view.to), grain, weekStart), grain) - 1 };
  const tracks: Track[] = groups.map((g) => {
    const now = points(series, g.keys, drawn, grain, weekStart, partial);
    const back = split
      ? null
      : now.map((p): Point => {
          const r = { from: p.from - shift, to: p.to - shift };
          // A week or month the data starts inside would look like a climb from 0.
          const inside = r.from >= series.from && r.from < series.from + series.days;
          return { ...r, value: inside ? sumOfKeys(series, g.keys, r) : null, state: 'ok' };
        });
    return { ...g, label: showKey(g.key), now, then: back };
  });

  const unusual = useMemo(() => {
    if (split || grain !== 'day' || compact) return [];
    const days = Array.from({ length: series.days }, (_, i) => {
      const d = series.from + i;
      return series.present[i] && !partial(d) ? sumOfKeys(series, groups[0].keys, { from: d, to: d }) : null;
    });
    return unusualDays(days).map((u) => ({ ...u, day: series.from + u.index }));
  }, [series, groups, split, grain, partial, compact]);

  const stacked = mark === 'stacked' && split;
  // Stacks that are empty on most days, such as cancellations, are named above
  // each group's tallest bar. Steady ones are named at the right edge.
  const sparse = useMemo(() => {
    if (!stacked) return false;
    let empty = 0;
    for (let d = series.from; d < series.from + series.days; d++) if (!sumOfKeys(series, series.keys, { from: d, to: d })) empty++;
    return empty > series.days / 2;
  }, [series, stacked]);
  const narrow = width < 520;
  const nowLabel = showRange(time.range);
  const thenLabel = time.compare.kind === 'year' ? 'A year before' : time.compare.kind === 'range' ? showRange(time.before) : 'Period before';
  const longest = split && !sparse ? Math.max(...tracks.map((t) => textWidth(t.label, 13))) : 0;
  const m = {
    left: compact ? 40 : 46,
    right: compact ? 6 : sparse ? 12 : split ? Math.min(longest + 22, width * 0.3) : narrow ? 10 : 104,
    top: (props.title ? 20 : 8) + (props.notes.length ? (compact ? 6 : 24) : compact ? 2 : 6),
    bottom: compact ? 20 : 24
  };
  const pw = Math.max(10, width - m.left - m.right);
  const ph = Math.max(10, height - m.top - m.bottom);
  const days = view.to - view.from + 1;
  const px = pw / days;
  const xd = (day: number) => m.left + (day - view.from + 0.5) * px;
  const xp = (p: Range) => xd((p.from + p.to) / 2);

  // The top of the scale follows how much of each edge bin is in view, so it
  // moves smoothly with the ruler instead of jumping.
  let lo = 0;
  let hi = 0;
  const weigh = (v: number | null, p: Range) => {
    if (v === null) return;
    const c = Math.min(1, Math.max(0, (Math.min(p.to + 1, view.to + 1) - Math.max(p.from, view.from)) / Math.min(p.to - p.from + 1, 2)));
    hi = Math.max(hi, v * c);
    lo = Math.min(lo, v * c);
  };
  const nBins = tracks[0].now.length;
  if (stacked) for (let i = 0; i < nBins; i++) weigh(tracks.reduce((a, t) => a + Math.max(0, t.now[i].value ?? 0), 0), tracks[0].now[i]);
  else
    for (const t of tracks)
      for (let i = 0; i < nBins; i++) {
        weigh(t.now[i].value, t.now[i]);
        weigh(t.then?.[i].value ?? null, t.now[i]);
      }
  if (props.top !== undefined) hi = props.top;
  // A line of rates or averages may leave zero out, so a real change shows.
  // Bars and totals always start at zero.
  if (mark === 'line' && !stacked && (metric.def.kind === 'ratio' || metric.def.agg === 'average') && lo === 0) {
    let low = hi;
    const lower = (v: number | null, p: Range) => {
      if (v === null) return;
      const c = Math.min(1, Math.max(0, (Math.min(p.to + 1, view.to + 1) - Math.max(p.from, view.from)) / Math.min(p.to - p.from + 1, 2)));
      low = Math.min(low, v + (hi - v) * (1 - c));
    };
    for (const t of tracks) for (let i = 0; i < nBins; i++) {
      lower(t.now[i].value, t.now[i]);
      lower(t.then?.[i].value ?? null, t.now[i]);
    }
    lo = Math.max(0, low - (hi - low) * 0.5);
  }
  if (hi === lo) hi = lo + 1;
  hi += (hi - lo) * (sparse ? 0.16 : 0.06);
  const y = (v: number) => m.top + ph - ((v - lo) / (hi - lo)) * ph;
  const ticks = yTicks(lo, hi, compact ? 2 : ph < 130 ? 3 : 4);

  const bins: Bin[] = tracks[0].now
    .map((p) => ({ from: p.from, to: p.to, x: xp(p) }))
    .filter((b) => b.x >= m.left - 1 && b.x <= m.left + pw + 1 && b.from <= series.from + series.days - 1);
  const point = usePointing({ bins, onExplain: props.onExplain && ((r) => props.onExplain!(r, only)), onNote: props.onNote });
  const hover = point.at === null ? null : bins[point.at];
  const at = hover ? tracks[0].now.findIndex((p) => p.from === hover.from) : -1;

  const barW = Math.max(1, Math.min(26, px * (tracks[0].now[0] ? rangeLength(tracks[0].now[0]) : 1) - (px > 4 ? 2 : 0.5)));
  const peak = unusual.filter((u) => u.day >= view.from && u.day <= view.to).reduce<(typeof unusual)[number] | null>((a, u) => (a && Math.abs(a.value - a.usual) >= Math.abs(u.value - u.usual) ? a : u), null);
  const pins = placeNotes(props.notes, view, xd, m.left, m.left + pw, !compact, peak?.day ?? null);
  const missing = tracks[0].now.filter((p) => p.state === 'missing' && p.to <= time.last && p.from >= time.first);

  // A steady stack is named beside its last full bar, so a quiet final day
  // can't squeeze the names together.
  const inView = (i: number) => xp(tracks[0].now[i]) >= m.left && xp(tracks[0].now[i]) <= m.left + pw + 1;
  const parts = (i: number) => tracks.filter((t) => t.now[i].value).length;
  let bar = nBins - 1;
  if (stacked) {
    const seen = tracks[0].now.map((_, i) => i).filter(inView);
    const most = Math.max(0, ...seen.map(parts));
    bar = seen.filter((i) => parts(i) >= Math.min(most, tracks.length - 1)).pop() ?? bar;
  }
  // Direct labels at the right end of each line or stack.
  const ends = tracks.map((t) => {
    let i = stacked ? bar : t.now.length - 1;
    while (!stacked && i > 0 && (t.now[i].value === null || xp(t.now[i]) > m.left + pw + 1)) i--;
    if (!stacked) return { x: xp(t.now[i]), y: y(t.now[i].value ?? 0), i };
    const k = tracks.indexOf(t);
    const under = tracks.slice(0, k).reduce((a, u) => a + Math.max(0, u.now[i].value ?? 0), 0);
    return { x: xp(t.now[i]) + barW / 2, y: y(under + Math.max(0, t.now[i].value ?? 0) / 2), i };
  });
  const beside = (t: Track) => !sparse && (!stacked || Boolean(t.now[bar]?.value));
  const peaks = !stacked ? [] : tracks.filter((t) => !beside(t)).flatMap((t) => {
    let best = -1;
    t.now.forEach((p, i) => {
      if ((p.value ?? 0) > (best < 0 ? 0 : t.now[best].value!) && xp(p) >= m.left && xp(p) <= m.left + pw) best = i;
    });
    if (best < 0) return [];
    const x = xp(t.now[best]);
    const w = textWidth(t.label, 13);
    return [{ key: t.key, label: t.label, x: Math.min(m.left + pw - w / 2, Math.max(m.left + w / 2 + 2, x)), w, y: y(tracks.reduce((a, u) => a + Math.max(0, u.now[best].value ?? 0), 0)) - 5 }];
  }).sort((a, b) => a.x - b.x);
  for (let i = 1; i < peaks.length; i++) for (let k = 0; k < i; k++) if (peaks[i].x - peaks[k].x < (peaks[i].w + peaks[k].w) / 2 + 6 && Math.abs(peaks[i].y - peaks[k].y) < 14) peaks[i].y = peaks[k].y - 14;
  const shownEnds = split && !compact ? spread(ends.map((e) => e.y), 15, m.top + 6, m.top + ph - 2) : [];
  const then = tracks[0].then;
  const thenEnd = then && [...then].reverse().find((p, k) => p.value !== null && xp(tracks[0].now[then.length - 1 - k]) <= m.left + pw + 1);
  const thenX = thenEnd ? xp(tracks[0].now[then!.indexOf(thenEnd)]) : 0;
  const pair = !split && !compact && !narrow && mark === 'line' && thenEnd ? spread([ends[0].y, y(thenEnd.value!)], 32, m.top + 8, m.top + ph - 12) : null;

  const describe = (i: number) => {
    const p = tracks[0].now[i];
    const date = grain === 'day' ? showDay(p.from, 'week') : showRange(p);
    return { p, date };
  };
  const spoken =
    hover && at >= 0
      ? `${describe(at).date}: ${tracks.map((t) => `${split ? `${t.label} ` : ''}${show(t.now[at].value, unit)}`).join(', ')}`
      : '';

  return (
    <div
      className='relative rounded-sm'
      tabIndex={props.onExplain ? 0 : undefined}
      role={props.onExplain ? 'group' : 'img'}
      aria-roledescription='chart'
      aria-label={`${props.label}. ${props.onExplain ? 'Use the arrow keys to read values, Shift to select, and Enter to explain a change.' : ''}`}
      {...point.keys}
    >
      <svg width={width} height={height} className='plot block touch-pan-y select-none' data-export aria-hidden='true'>
        <defs>
          <clipPath id={clip}>
            <rect x={m.left} y={0} width={pw + 6} height={height} />
          </clipPath>
        </defs>
        {props.title && (
          <text x={m.left} y={13} className='strong' fontSize={13}>
            {cut(props.title, pw, 13)}
          </text>
        )}
        {ticks.map((t) => (
          <g key={t}>
            <line x1={m.left} x2={m.left + pw} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} />
            <text x={m.left - 6} y={y(t) + 4} textAnchor='end'>
              {showAxis(t, unit)}
            </text>
          </g>
        ))}
        {(compact ? compactTicks(view, pw, weekStart) : xTicks(view, pw, weekStart)).map((t) => {
          const x = xd(t.day - 0.5);
          const w = textWidth(t.label);
          if (x < m.left - 1 || x + w > width - 2 || x > m.left + pw) return null;
          return (
            <g key={t.day}>
              <line x1={x} x2={x} y1={m.top + ph} y2={m.top + ph + 5} stroke='var(--before)' />
              <text x={x + 3} y={m.top + ph + 16} className={t.strong ? 'ink' : ''}>
                {t.label}
              </text>
            </g>
          );
        })}
        <g clipPath={`url(#${clip})`}>
          {props.focus && !point.selection && <rect x={xd(props.focus.from - 0.5)} width={rangeLength(props.focus) * px} y={m.top} height={ph} fill='var(--wash)' />}
          {(point.selection || hover) && (
            <rect
              x={point.selection ? xd(point.selection.from - 0.5) : hover!.x - Math.max(3, barW / 2 + 1)}
              width={point.selection ? (rangeLength(point.selection) || 1) * px : Math.max(6, barW + 2)}
              y={m.top}
              height={ph}
              fill='var(--wash)'
            />
          )}
          {missing.map((p) => (
            <g key={p.from} stroke='var(--before)'>
              {/* No rows at all: a crossed-out slot, never a point at zero. */}
              <line x1={xp(p) - 3} x2={xp(p) + 3} y1={m.top + ph - 7} y2={m.top + ph - 1} />
              <line x1={xp(p) + 3} x2={xp(p) - 3} y1={m.top + ph - 7} y2={m.top + ph - 1} />
            </g>
          ))}
          {mark === 'line' ? (
            <>
              {then && <path d={line(tracks[0].now.map((p, i) => ({ ...p, value: then[i].value })), xp, y, () => true)} fill='none' stroke='var(--before)' strokeWidth={1.25} strokeLinejoin='round' />}
              {tracks.map((t) => (
                <g key={t.key} fill='none' stroke={t.color} strokeLinejoin='round' strokeLinecap='round'>
                  <path d={line(t.now, xp, y, (p) => p.state === 'ok')} strokeWidth={split ? 1.75 : compact ? 1.75 : 2.25} />
                  {t.now.map((p, i) => {
                    if (p.state !== 'partial' || p.value === null) return null;
                    const q = t.now[i - 1];
                    return (
                      <g key={p.from}>
                        {q?.value != null && <line x1={xp(q)} y1={y(q.value)} x2={xp(p)} y2={y(p.value)} strokeWidth={1.5} strokeDasharray='1 4' />}
                        <circle cx={xp(p)} cy={y(p.value)} r={3} fill='var(--background)' strokeWidth={1.5} />
                      </g>
                    );
                  })}
                  {t.now.map((p, i) => (p.state === 'ok' && t.now[i - 1]?.state !== 'ok' && t.now[i + 1]?.state !== 'ok' && p.value !== null ? <circle key={p.from} cx={xp(p)} cy={y(p.value)} r={2} fill={t.color} /> : null))}
                </g>
              ))}
            </>
          ) : (
            tracks[0].now.map((p, i) => {
              let base = 0;
              const x = xp(p) - barW / 2;
              return (
                <g key={p.from}>
                  {(stacked ? tracks : tracks.slice(0, 1)).map((t) => {
                    const v = t.now[i].value;
                    if (!v) return null;
                    const a = stacked ? base : 0;
                    base = a + v;
                    const [y1, y2] = [y(Math.max(a, base)), y(Math.min(a, base))];
                    const gap = stacked && y2 - y1 > 3 ? 1 : 0;
                    const open = p.state === 'partial';
                    return (
                      <rect key={t.key} x={x + (open ? 0.75 : 0)} width={Math.max(0.5, barW - (open ? 1.5 : 0))} y={y1 + gap} height={Math.max(0.75, y2 - y1 - gap)}
                        fill={open ? 'var(--background)' : t.color} stroke={open ? t.color : 'none'} strokeWidth={1.5} strokeDasharray={open ? '2 2' : undefined} />
                    );
                  })}
                  {!stacked && then?.[i].value != null && <line x1={x - 1} x2={x + barW + 1} y1={y(then[i].value!)} y2={y(then[i].value!)} stroke='var(--foreground)' strokeOpacity={0.55} strokeWidth={1.25} />}
                </g>
              );
            })
          )}
          {unusual.filter((u) => u.day >= view.from - 1 && u.day <= view.to + 1).map((u) => (
            <circle key={u.day} cx={xd(u.day)} cy={y(u.value)} r={5} fill='var(--background)' stroke='var(--foreground)' strokeWidth={1.5} />
          ))}
          {hover && at >= 0 && mark === 'line' && tracks.map((t) => (t.now[at].value === null ? null : <circle key={t.key} cx={hover.x} cy={y(t.now[at].value!)} r={4} fill={t.color} stroke='var(--background)' strokeWidth={2} />))}
        </g>

        {/* Labels on the lines themselves. */}
        {peaks.map((p) => <text key={p.key} x={p.x} y={p.y} textAnchor='middle' className='strong halo' fontSize={13}>{p.label}</text>)}
        {split && !compact && tracks.map((t, i) => beside(t) && (
          <g key={t.key}>
            <path d={`M${ends[i].x + 5} ${ends[i].y}L${m.left + pw + 5} ${ends[i].y}L${m.left + pw + 11} ${shownEnds[i]}`} fill='none' stroke={t.color} strokeWidth={1.25} />
            <text x={m.left + pw + 15} y={shownEnds[i] + 4} className='ink' fontSize={13}>
              {cut(t.label, m.right - 16, 13)}
            </text>
          </g>
        ))}
        {pair && (
          <g>
            <path d={`M${ends[0].x + 4} ${ends[0].y}L${m.left + pw + 5} ${pair[0]}`} stroke='var(--now)' fill='none' />
            <text x={m.left + pw + 9} y={pair[0] + 1} className='strong' fontSize={13} style={{ fill: 'var(--now)' }}>This period</text>
            <text x={m.left + pw + 9} y={pair[0] + 15}>{cut(nowLabel.replace(/, \d{4}$/, ''), m.right - 8)}</text>
            <path d={`M${thenX + 4} ${y(thenEnd!.value!)}L${m.left + pw + 5} ${pair[1]}`} stroke='var(--before)' fill='none' />
            <text x={m.left + pw + 9} y={pair[1] + 1} fontSize={13}>{cut(thenLabel, m.right - 8, 13)}</text>
            {time.compare.kind !== 'range' && <text x={m.left + pw + 9} y={pair[1] + 15}>{cut(showRange(time.before).replace(/, \d{4}/g, ''), m.right - 8)}</text>}
          </g>
        )}
        {pins.map((p) => (
          <g key={p.note.id}>
            <line x1={p.mid} x2={p.mid} y1={m.top - 7} y2={m.top + ph} stroke='var(--foreground)' strokeOpacity={0.35} />
            {p.b - p.a > 8 && p.note.to > p.note.from ? <path d={`M${p.a} ${m.top - 3}V${m.top - 7}H${p.b}V${m.top - 3}`} fill='none' stroke='var(--foreground)' /> : <circle cx={p.mid} cy={m.top - 7} r={2.5} fill='var(--foreground)' />}
            {p.text && (
              <text x={p.tx} y={m.top - 13} className='ink halo'>
                {p.text}
              </text>
            )}
          </g>
        ))}
        {props.onExplain && <rect {...point.layer} x={m.left} y={m.top - 4} width={pw} height={ph + 8} fill='transparent' className='cursor-crosshair' style={{ touchAction: 'pan-y' }} />}
      </svg>
      <span className='sr-only' aria-live='polite'>{spoken}</span>
      <NoteButtons pins={pins} width={width} top={m.top} compact={compact} onOpen={props.onOpenNote} />
      {hover && at >= 0 && (
        <Reading x={hover.x} y={point.touch ? m.top - 14 : m.top + 4} width={width} touch={point.touch}>
          {point.selection ? (
            <p>
              <b className='font-medium'>{showRange(point.selection)}</b>
              <br />
              <span className='text-muted-foreground'>{point.byKeys ? 'Press Enter to explain it' : 'Let go to explain it'}</span>
            </p>
          ) : (
            <ReadingRows date={describe(at).date} tracks={tracks} at={at} unit={unit} split={split} state={tracks[0].now[at].state} thenDate={then && grain === 'day' ? showDay(then[at].from, 'week') : then ? showRange(then[at]) : ''} usual={unusual.find((u) => u.day === hover.from)?.usual} />
          )}
          {point.held && props.onExplain && (
            <Button size='sm' className='mt-2 w-full' onClick={() => props.onExplain!(hover, only)}>
              Explain {grain === 'day' ? 'this day' : `this ${grain}`}
            </Button>
          )}
        </Reading>
      )}
    </div>
  );
});

function compactTicks(view: Range, width: number, weekStart: number) {
  const all = xTicks(view, width, weekStart);
  const every = Math.max(1, Math.ceil(all.length / Math.max(1, Math.floor(width / 64))));
  return all.filter((t) => Math.round(t.day / 7) % every === 0 || all.length < 4);
}

function ReadingRows({ date, tracks, at, unit, split, state, thenDate, usual }: { date: string; tracks: Track[]; at: number; unit: Metric['unit']; split: boolean; state: Point['state']; thenDate: string; usual?: number }) {
  const now = tracks[0].now[at].value;
  const then = tracks[0].then?.[at].value ?? null;
  return (
    <div className='figures'>
      <p className='font-medium'>{date}</p>
      {state === 'missing' ? (
        <p className='text-muted-foreground'>No rows for these days</p>
      ) : split ? (
        <ul className='mt-1 space-y-0.5'>
          {[...tracks].sort((a, b) => (b.now[at].value ?? 0) - (a.now[at].value ?? 0)).map((t) => (
            <li key={t.key} className='flex items-center gap-2'>
              <span className='h-0.5 w-3 shrink-0' style={{ background: t.color }} />
              <span className='grow truncate pr-3'>{t.label}</span>
              <span className='font-medium'>{show(t.now[at].value, unit)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <dl className='mt-0.5 grid grid-cols-[auto_auto] gap-x-4'>
          <dt className='text-now'>This period</dt>
          <dd className='text-right font-medium'>{show(now, unit)}</dd>
          {then !== null && (
            <>
              <dt className='text-muted-foreground'>{thenDate}</dt>
              <dd className='text-right text-muted-foreground'>{show(then, unit)}</dd>
              <dt className='text-muted-foreground'>Change</dt>
              <dd className='text-right'>{showChange(now === null ? null : now - then, unit)}{unit === 'percent' ? '' : ` (${showPercentChange(now, then)})`}</dd>
            </>
          )}
        </dl>
      )}
      {state === 'partial' && <p className='mt-1 text-muted-foreground'>Not complete yet</p>}
      {usual !== undefined && <p className='mt-1 text-muted-foreground'>Unusual: a typical {date.slice(0, 3)} is {show(usual, unit)}</p>}
    </div>
  );
}
