import { LocalStore, memoryShelf } from '~/client/local';
import { compareRange, parseDay, type Range } from '~/core/dates';
import { explain, sentence } from '~/core/explain';
import { show } from '~/core/format';
import { splitsOf, sumOfKeys, toSeries } from '~/core/metrics';
import type { DailyAnswer, TableDef, TotalsAnswer } from '~/core/types';
import { events } from './skerry-line';

/**
 * Everything the landing page shows before the full engine loads. `pnpm
 * sample` writes it to landing.json, and a test fails when that file is stale.
 */
export type Plate = {
  key: string;
  metric: string;
  title: string;
  words: string;
  /** Days on the small chart, and the ones that stand out. */
  view: Range;
  range: Range;
  values: (number | null)[];
};
export type Landing = {
  tables: Pick<TableDef, 'id' | 'rows' | 'firstDay' | 'lastDay' | 'hasHours'>[];
  revenue: DailyAnswer;
  week: { range: Range; now: number; then: number };
  plates: Plate[];
};

const D = (iso: string) => parseDay(iso)!;
const storm = Object.keys(events.storm.canceled).sort();
const plan = [
  { key: 'storm', metric: 'canceled', title: events.storm.name, range: { from: D(storm[0]), to: D(storm[storm.length - 1]) } },
  { key: 'festival', metric: 'passengers', title: `${events.festival.name} festival`, range: { from: D(events.festival.from), to: D(events.festival.to) } },
  { key: 'form', metric: 'completion', title: 'A broken form on phones', range: { from: D(events.brokenForm.from), to: D(events.brokenForm.to) } },
  { key: 'route', metric: 'passengers', title: 'A new route', range: { from: D(events.newRoute.from), to: D(events.newRoute.from) + 27 } },
  { key: 'fare', metric: 'carFare', title: 'A higher fare for cars', range: { from: D(events.fareChange.from), to: D(events.fareChange.from) + 27 } }
];

export async function buildLanding(): Promise<Landing> {
  const store = await LocalStore.open(memoryShelf());
  const meta = store.meta();
  const daily = async (metricId: string) => {
    const r = await store.ask({ chart: null, metricId, split: null, filters: [], q: 'daily', ranges: [] });
    return { top: r.top as DailyAnswer, series: toSeries(r.measure, r.top as DailyAnswer, r.bottom as DailyAnswer | null) };
  };
  const plates: Plate[] = [];
  for (const p of plan) {
    const metric = meta.metrics.find((m) => m.id === p.metric)!;
    const ranges = [p.range, compareRange(p.range, { kind: 'previous' })];
    const looks = [];
    for (const split of [null, ...splitsOf(meta, metric)]) {
      const r = await store.ask({ chart: null, metricId: metric.id, split, filters: [], q: 'totals', ranges });
      const x = explain(r.measure, r.top as TotalsAnswer, r.bottom as TotalsAnswer | null);
      if (x) looks.push({ split, x, measure: r.measure });
    }
    const [whole, ...splits] = looks;
    const best = splits.sort((a, b) => b.x.focus - a.x.focus)[0];
    const { series } = await daily(metric.id);
    const last = series.from + series.days - 1;
    const pad = Math.round((55 - (p.range.to - p.range.from)) / 2);
    const to = Math.min(last - 1, p.range.to + pad);
    const view = { from: to - 55, to };
    plates.push({
      key: p.key, metric: metric.id, title: p.title, range: p.range, view,
      words: `${metric.name} ${whole.x.totalUnits < 0 ? 'fell' : 'rose'} from ${show(whole.x.prev, metric.unit)} to ${show(whole.x.cur, metric.unit)}.${best ? ` ${sentence(best.measure, best.x, best.split!)}` : ''}`,
      values: Array.from({ length: 56 }, (_, i) => {
        const v = sumOfKeys(series, series.keys, { from: view.from + i, to: view.from + i });
        return v === null ? null : Math.round(v * 1e4) / 1e4;
      })
    });
  }
  const { top, series } = await daily('revenue');
  const whole = meta.tables[0].partialDay === null ? meta.tables[0].lastDay! : meta.tables[0].partialDay - 1;
  const range = { from: whole - 6, to: whole };
  return {
    tables: meta.tables.map(({ id, rows, firstDay, lastDay, hasHours }) => ({ id, rows, firstDay, lastDay, hasHours })),
    revenue: top,
    week: { range, now: sumOfKeys(series, series.keys, range)!, then: sumOfKeys(series, series.keys, compareRange(range, { kind: 'previous' }))! },
    plates
  };
}
