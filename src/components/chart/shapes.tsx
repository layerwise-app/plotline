import { useMemo } from 'react';
import type { HoursReply } from '~/client/ask';
import { useTime } from '~/client/time';
import { weekday, weekdayNames, type Range } from '~/core/dates';
import { show, showKey, showPercentChange } from '~/core/format';
import { rankKeys, sumBefore, sumOfKeys, valueOf, type Series } from '~/core/metrics';
import { REST, type Metric } from '~/core/types';
import { categoryColor, cut, textWidth } from './scale';

/** Horizontal bars for the range, longest first. A tick marks the period before. */
export function RankBars({ series, metric, width, onPick, label }: { series: Series; metric: Metric; width: number; label: string; onPick?: (key: string) => void }) {
  const time = useTime();
  const { shown, rest } = rankKeys(series, 8);
  const rows = [...shown.map((k) => ({ key: k, keys: [k] })), ...(rest.length ? [{ key: REST, keys: rest }] : [])]
    .map((r) => ({ ...r, now: sumOfKeys(series, r.keys, time.range) ?? 0, then: sumBefore(series, r.keys, time.before) }))
    .sort((a, b) => (a.key === REST ? 1 : b.key === REST ? -1 : b.now - a.now));
  const names = Math.min(width * 0.36, Math.max(...rows.map((r) => textWidth(showKey(r.key), 14))) + 12);
  const max = Math.max(1e-9, ...rows.flatMap((r) => [r.now, r.then ?? 0]));
  const span = width - names - 78;
  const h = 30;
  return (
    <svg width={width} height={rows.length * h + 4} className='plot block' data-export role='img' aria-label={label}>
      {rows.map((r, i) => (
        <g key={r.key} transform={`translate(0 ${i * h})`} className={onPick ? 'cursor-pointer' : ''} onClick={() => onPick?.(r.key)}>
          <title>{`${showKey(r.key)}: ${show(r.now, metric.unit)}${r.then === null ? '' : `, ${show(r.then, metric.unit)} in the earlier period`}`}</title>
          <rect width={width} height={h} fill='transparent' />
          <text x={0} y={20} className='ink' fontSize={14}>{cut(showKey(r.key), names - 8, 14)}</text>
          <rect x={names} y={8} width={Math.max(1, (Math.max(0, r.now) / max) * span)} height={15} fill='var(--now)' />
          {r.then !== null && <line x1={names + (Math.max(0, r.then) / max) * span} x2={names + (Math.max(0, r.then) / max) * span} y1={4} y2={27} stroke='var(--foreground)' strokeWidth={1.5} strokeOpacity={0.6} />}
          <text x={names + (Math.max(r.now, r.then ?? 0, 0) / max) * span + 8} y={20} className='strong' fontSize={13}>{show(r.now, metric.unit)}</text>
        </g>
      ))}
    </svg>
  );
}

export function Funnel({ steps, width, onPick, label }: { steps: { metric: Metric; now: number | null; then: number | null }[]; width: number; label: string; onPick?: (m: Metric) => void }) {
  const max = Math.max(1, ...steps.flatMap((s) => [s.now ?? 0, s.then ?? 0]));
  const h = 74;
  return (
    <svg width={width} height={steps.length * h} className='plot block' data-export role='img' aria-label={label}>
      {steps.map((s, i) => {
        const w = Math.max(1, ((s.now ?? 0) / max) * width);
        const t = ((s.then ?? 0) / max) * width;
        const from = i ? steps[i - 1] : null;
        const rate = from?.now ? (s.now ?? 0) / from.now : null;
        const before = from?.then ? (s.then ?? 0) / from.then : null;
        return (
          <g key={s.metric.id} transform={`translate(0 ${i * h})`} className={onPick ? 'cursor-pointer' : ''} onClick={() => onPick?.(s.metric)}>
            <rect width={width} height={h} fill='transparent' />
            <text x={0} y={16} className='strong' fontSize={14}>{s.metric.name}</text>
            <text x={width} y={16} textAnchor='end' className='ink' fontSize={14}>{show(s.now, s.metric.unit)}</text>
            <rect x={0} y={23} width={w} height={20} fill='var(--now)' />
            {s.then !== null && <line x1={Math.min(width - 1, t)} x2={Math.min(width - 1, t)} y1={21} y2={45} stroke='var(--foreground)' strokeWidth={1.5} strokeOpacity={0.6} />}
            {rate !== null && (
              <text x={0} y={59}>
                {`${show(rate, 'percent')} of ${from!.metric.name.toLowerCase()}${before === null ? '' : `, ${show(before, 'percent')} before`}`}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function heatCells(reply: HoursReply, range: Range) {
  const top = new Float64Array(7 * 24);
  const bottom = new Float64Array(7 * 24);
  const seen = new Uint8Array(7 * 24);
  for (const [d, h, v] of reply.top.cells)
    if (d >= range.from && d <= range.to) {
      top[weekday(d) * 24 + h] += v;
      seen[weekday(d) * 24 + h] = 1;
    }
  for (const [d, h, v] of reply.bottom?.cells ?? []) if (d >= range.from && d <= range.to) bottom[weekday(d) * 24 + h] += v;
  return Array.from({ length: 7 * 24 }, (_, i) => (seen[i] ? valueOf(reply.measure, top[i], reply.bottom ? bottom[i] : null) : null));
}

/** One hue from light to dark. A slot with no rows stays paper with a dot. */
export function Heat({ reply, metric, width, weekStart, label, onRead, tall }: { reply: HoursReply; metric: Metric; width: number; weekStart: number; label: string; onRead: (s: string) => void; tall?: boolean }) {
  const { range } = useTime();
  const cells = useMemo(() => heatCells(reply, range), [reply, range]);
  const used = Array.from({ length: 24 }, (_, h) => h).filter((h) => Array.from({ length: 7 }, (_, d) => cells[d * 24 + h]).some((v) => v !== null));
  if (!used.length) return <p className='py-8 text-center text-muted-foreground'>These rows have no time of day. A heat grid needs a date with a time.</p>;
  const hours = Array.from({ length: used[used.length - 1] - used[0] + 1 }, (_, i) => used[0] + i);
  const values = cells.filter((v): v is number => v !== null);
  const max = Math.max(1e-9, ...values);
  const left = 38;
  const cw = (width - left) / hours.length;
  const ch = Math.min(tall ? 72 : 30, Math.max(22, cw * 0.8));
  const hour = (h: number) => `${h % 12 || 12}${h < 12 ? ' AM' : ' PM'}`;
  const best = values.length ? cells.indexOf(Math.max(...values)) : -1;
  return (
    <svg width={width} height={ch * 7 + 24} className='plot block' data-export role='img' aria-label={label} onPointerLeave={() => onRead('')}>
      {Array.from({ length: 7 }, (_, k) => (k + weekStart) % 7).map((d, r) => (
        <g key={d}>
          <text x={0} y={r * ch + ch / 2 + 4} className='ink' fontSize={13}>{weekdayNames[d]}</text>
          {hours.map((h, c) => {
            const v = cells[d * 24 + h];
            const x = left + c * cw;
            const s = v === null ? 0 : Math.max(0, v) / max;
            return (
              <g key={h} onPointerEnter={() => onRead(v === null ? `${weekdayNames[d]}, ${hour(h)}: no rows` : `${weekdayNames[d]}, ${hour(h)}: ${show(v, metric.unit)}`)}>
                <rect x={x + 1} y={r * ch + 1} width={Math.max(1, cw - 2)} height={ch - 2} fill={v === null ? 'transparent' : `color-mix(in oklab, var(--now) ${Math.round(6 + s * 94)}%, var(--background))`} />
                {v === null && <circle cx={x + cw / 2} cy={r * ch + ch / 2} r={1} fill='var(--before)' />}
                {d * 24 + h === best && cw > 26 && <text x={x + cw / 2} y={r * ch + ch / 2 + 4} textAnchor='middle' style={{ fill: 'var(--primary-foreground)' }}>{show(v, metric.unit)}</text>}
              </g>
            );
          })}
        </g>
      ))}
      {hours.map((h, c) => (c % Math.max(1, Math.ceil(40 / cw)) ? null : <text key={h} x={left + c * cw + 1} y={ch * 7 + 17}>{hour(h)}</text>))}
    </svg>
  );
}

/** A small line for a table row: now in cobalt, the period before in gray. */
export function Spark({ series, keys, width = 120, height = 28, grain }: { series: Series; keys: string[]; width?: number; height?: number; grain?: 'day' | 'week' }) {
  const { range, before } = useTime();
  const n = range.to - range.from + 1;
  const step = grain === 'week' || n > 70 ? 7 : 1;
  const get = (from: number) =>
    Array.from({ length: Math.ceil(n / step) }, (_, i) => {
      const a = from + i * step;
      const r = { from: a, to: a + step - 1 };
      return a < series.from || a >= series.from + series.days ? null : sumOfKeys(series, keys, r);
    });
  const [a, b] = [get(range.from), get(before.from)];
  const all = [...a, ...b].filter((v): v is number => v !== null);
  const hi = Math.max(1e-9, ...all);
  const lo = Math.min(0, ...all);
  const path = (l: (number | null)[]) => {
    let pen = false;
    return l.map((v, i) => {
      if (v === null) return ((pen = false), '');
      const s = `${pen ? 'L' : 'M'}${((i / Math.max(1, l.length - 1)) * (width - 6) + 3).toFixed(1)} ${(height - 3 - ((v - lo) / (hi - lo)) * (height - 6)).toFixed(1)}`;
      pen = true;
      return s;
    }).join('');
  };
  return (
    <svg width={width} height={height} aria-hidden='true' className='block overflow-visible'>
      <path d={path(b)} fill='none' stroke='var(--before)' strokeWidth={1} />
      <path d={path(a)} fill='none' stroke='var(--now)' strokeWidth={1.5} strokeLinejoin='round' />
    </svg>
  );
}

export const Swatch = ({ name, all }: { name: string; all: string[] }) => <span className='inline-block h-0.5 w-3' style={{ background: categoryColor(name, all) }} />;
export const change = (now: number | null, then: number | null) => showPercentChange(now, then);
