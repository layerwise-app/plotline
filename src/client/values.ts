import { compareShift, type Grain, type Range } from '~/core/dates';
import { points, rankKeys, sumBefore, sumOfKeys, type Series } from '~/core/metrics';
import { showKey } from '~/core/format';
import { REST, type Metric } from '~/core/types';
import { showDay, showRange, isoDay } from '~/core/dates';
import { useSettled, useTime, type TimeState } from './time';
import { isDistinctSeries, useTotals, type Subject } from './workspace';
import { valueOf } from '~/core/metrics';

export type Cell = string | number | null;
export type Grid = Cell[][];
const tidy = (v: number | null, m: Metric) => (v === null ? null : +v.toFixed(m.unit === 'percent' ? 6 : 4));

/**
 * A metric's value for the range and the one before. Distinct counts can't be
 * added up from days, so the store counts them once the ruler rests.
 */
export function useValue(series: Series | null, s: Subject): { now: number | null; then: number | null; stale: boolean } {
  const { range, before } = useTime();
  const distinct = series !== null && isDistinctSeries(series);
  const ranges = useSettled([range, before]);
  const t = useTotals({ ...s, split: null }, ranges, distinct);
  if (!series) return { now: null, then: null, stale: true };
  if (distinct) {
    const r = t.reply;
    const at = (i: number) => (r ? valueOf(r.measure, r.top.all[i], r.bottom?.all[i] ?? null) : null);
    return { now: at(0), then: before.from < series.from ? null : at(1), stale: t.stale || ranges[0].from !== range.from || ranges[0].to !== range.to };
  }
  return { now: sumOfKeys(series, series.keys, range), then: sumBefore(series, series.keys, before), stale: false };
}

/** The same numbers a time chart draws, as a table. */
export function timeGrid(series: Series, metric: Metric, time: TimeState, grain: Grain, weekStart: number, partial: (d: number) => boolean): Grid {
  const split = series.keys.some((k) => k !== '');
  const shift = compareShift(time.range, time.compare);
  if (split) {
    const { shown, rest } = rankKeys(series, 6);
    const cols = [...shown.map((k) => [k]), ...(rest.length ? [rest] : [])];
    const lists = cols.map((keys) => points(series, keys, time.range, grain, weekStart, partial));
    return [
      ['Date', ...shown.map(showKey), ...(rest.length ? [showKey(REST)] : [])],
      ...(lists[0] ?? []).map((p, i) => [dates(p, grain), ...lists.map((l) => tidy(l[i].value, metric))])
    ];
  }
  return [
    ['Date', metric.name, 'Compared with', 'Value then'],
    ...points(series, series.keys, time.range, grain, weekStart, partial).map((p) => {
      const r = { from: p.from - shift, to: p.to - shift };
      const there = r.from >= series.from;
      return [`${dates(p, grain)}${p.state === 'partial' ? ' (not complete)' : ''}`, tidy(p.value, metric), dates(r, grain), there ? tidy(sumOfKeys(series, series.keys, r), metric) : null];
    })
  ];
}
const dates = (r: Range, grain: Grain) => (grain === 'day' ? isoDay(r.from) : `${isoDay(r.from)} to ${isoDay(r.to)}`);

export function splitGrid(series: Series, metric: Metric, split: string, range: Range, before: Range, max = 50): Grid {
  const { shown, rest } = rankKeys(series, max);
  const row = (name: string, keys: string[]): Cell[] => {
    const a = sumOfKeys(series, keys, range);
    const b = sumBefore(series, keys, before);
    return [name, tidy(a, metric), tidy(b, metric), a === null || b === null ? null : tidy(a - b, metric)];
  };
  return [
    [split, showRange(range), showRange(before), 'Change'],
    ...shown.map((k) => row(showKey(k), [k])),
    ...(rest.length ? [row(showKey(REST), rest)] : [])
  ];
}
export { showDay };
