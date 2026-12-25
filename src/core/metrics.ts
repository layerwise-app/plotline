import {
  bins,
  rangeLength,
  type Day,
  type Grain,
  type Range
} from './dates';
import {
  REST,
  type Column,
  type DailyAnswer,
  type Filter,
  type Metric,
  type MetricDef,
  type Part,
  type TableDef,
  type WorkspaceMeta
} from './types';

/**
 * What a metric means in stored data. Its value is
 * `top / 10^topScale`, divided by `bottom / 10^bottomScale` when there is one.
 * Ratios and averages always divide totals, never daily ratios.
 */
export type Measure = {
  metric: Metric;
  top: Part;
  topScale: number;
  bottom: Part | null;
  bottomScale: number;
  /** Filter or split names a table doesn't have. */
  missing: string[];
};

type Meta = Pick<WorkspaceMeta, 'tables' | 'metrics'>;

export const slotByName = (t: TableDef, name: string): Column | undefined =>
  t.columns.find((c) => c.kind === 'category' && c.name.toLowerCase() === name.toLowerCase());
export const columnById = (t: TableDef | undefined, id: string | null) =>
  t?.columns.find((c) => c.id === id);
export const categoriesOf = (t: TableDef) => t.columns.filter((c) => c.kind === 'category');

/** The base definitions a metric reads: itself, or its top and bottom. */
export function basesOf(meta: Meta, metric: Metric): Extract<MetricDef, { kind: 'base' }>[] {
  if (metric.def.kind === 'base') return [metric.def];
  const { top, bottom } = metric.def;
  return [top, bottom].flatMap((id) => {
    const m = meta.metrics.find((x) => x.id === id);
    return m?.def.kind === 'base' ? [m.def] : [];
  });
}

export function measure(
  meta: Meta,
  metric: Metric,
  filters: Filter[] = [],
  split: string | null = null
): Measure | null {
  const missing = new Set<string>();
  const part = (def: Extract<MetricDef, { kind: 'base' }>, agg: Part['agg']): { part: Part; scale: number } | null => {
    const table = meta.tables.find((t) => t.id === def.tableId);
    if (!table) return null;
    if (def.agg !== 'count' && !columnById(table, def.column)) return null;
    const own = def.filters.filter((f) => columnById(table, f.column));
    const extra = filters.flatMap((f) => {
      const c = slotByName(table, f.column);
      if (!c) {
        missing.add(f.column);
        return [];
      }
      return [{ ...f, column: c.id }];
    });
    const s = split ? slotByName(table, split) : undefined;
    if (split && !s) missing.add(split);
    return {
      part: {
        tableId: table.id,
        agg,
        column: agg === 'count' ? null : def.column,
        filters: [...own, ...extra],
        split: s?.id ?? null
      },
      scale: agg === 'sum' ? (columnById(table, def.column)?.scale ?? 0) : 0
    };
  };
  const bases = basesOf(meta, metric);
  if (metric.def.kind === 'base') {
    const d = metric.def;
    const top = part(d, d.agg === 'average' ? 'sum' : d.agg);
    const bottom = d.agg === 'average' ? part(d, 'filled') : null;
    if (!top || (d.agg === 'average' && !bottom)) return null;
    return {
      metric,
      top: top.part,
      topScale: top.scale,
      bottom: bottom?.part ?? null,
      bottomScale: 0,
      missing: [...missing]
    };
  }
  if (bases.length !== 2 || bases.some((b) => b.agg === 'average')) return null;
  const top = part(bases[0], bases[0].agg as Part['agg']);
  const bottom = part(bases[1], bases[1].agg as Part['agg']);
  if (!top || !bottom) return null;
  return {
    metric,
    top: top.part,
    topScale: top.scale,
    bottom: bottom.part,
    bottomScale: bottom.scale,
    missing: [...missing]
  };
}

export const isDistinct = (m: Measure) =>
  m.top.agg === 'distinct' || m.bottom?.agg === 'distinct';

/** Categories every table behind a metric has, by name. */
export function splitsOf(meta: Meta, metric: Metric): string[] {
  const tables = basesOf(meta, metric).map((b) => meta.tables.find((t) => t.id === b.tableId));
  if (!tables.length || tables.some((t) => !t)) return [];
  return categoriesOf(tables[0]!)
    .map((c) => c.name)
    .filter((n) => tables.every((t) => slotByName(t!, n)));
}

export function valueOf(m: Measure, top: number, bottom: number | null): number | null {
  const t = top / 10 ** m.topScale;
  if (!m.bottom) return t;
  return bottom ? t / (bottom / 10 ** m.bottomScale) : null;
}

/* Daily series: prefix sums make any range or bin a subtraction. */

export type Series = {
  from: Day;
  days: number;
  keys: string[];
  top: Map<string, Float64Array>;
  bottom: Map<string, Float64Array> | null;
  present: Uint8Array;
  measure: Measure;
};

const prefix = (v: number[] | undefined, days: number) => {
  const p = new Float64Array(days + 1);
  if (v) for (let i = 0; i < days; i++) p[i + 1] = p[i] + (v[i] ?? 0);
  return p;
};
/** Moves an answer onto another first day and length. */
const align = (a: DailyAnswer, from: Day, days: number) => {
  const move = (v: number[]) => {
    if (a.from === from && v.length === days) return v;
    const out = new Array<number>(days).fill(0);
    for (let i = 0; i < v.length; i++) {
      const j = i + a.from - from;
      if (j >= 0 && j < days) out[j] = v[i];
    }
    return out;
  };
  return { present: move(a.present), groups: a.groups.map((g) => ({ key: g.key, v: move(g.v) })) };
};

export function toSeries(m: Measure, topA: DailyAnswer, bottomA: DailyAnswer | null): Series {
  const list = [topA, ...(bottomA ? [bottomA] : [])].filter((a) => a.days > 0);
  const from = list.length ? Math.min(...list.map((a) => a.from)) : topA.from;
  const end = list.length ? Math.max(...list.map((a) => a.from + a.days)) : from;
  const days = end - from;
  const t = align(topA, from, days);
  const b = bottomA ? align(bottomA, from, days) : null;
  const keys = new Set([...t.groups, ...(b?.groups ?? [])].map((g) => g.key));
  const top = new Map<string, Float64Array>();
  const bottom = b ? new Map<string, Float64Array>() : null;
  for (const k of keys) {
    top.set(k, prefix(t.groups.find((g) => g.key === k)?.v, days));
    if (b) bottom!.set(k, prefix(b.groups.find((g) => g.key === k)?.v, days));
  }
  return {
    from,
    days,
    keys: [...keys],
    top,
    bottom,
    present: Uint8Array.from(t.present, (v, i) => (v || b?.present[i] ? 1 : 0)),
    measure: m
  };
}

const slice = (p: Float64Array | undefined, s: Series, r: Range) => {
  if (!p) return 0;
  const a = Math.min(Math.max(r.from - s.from, 0), s.days);
  const b = Math.min(Math.max(r.to - s.from + 1, a), s.days);
  return p[b] - p[a];
};
export const topIn = (s: Series, key: string, r: Range) => slice(s.top.get(key), s, r);
export const valueIn = (s: Series, key: string, r: Range): number | null =>
  valueOf(s.measure, topIn(s, key, r), s.bottom ? slice(s.bottom.get(key), s, r) : null);
export const sumOfKeys = (s: Series, keys: string[], r: Range): number | null => {
  let t = 0;
  let b = 0;
  for (const k of keys) {
    t += topIn(s, k, r);
    if (s.bottom) b += slice(s.bottom.get(k), s, r);
  }
  return valueOf(s.measure, t, s.bottom ? b : null);
};

/**
 * The same for the period a chart compares with, or null when the data starts
 * after that period does. Days before the first row are unknown, not 0.
 */
export const sumBefore = (s: Series, keys: string[], r: Range): number | null => (r.from < s.from ? null : sumOfKeys(s, keys, r));
/** The first day every table behind a metric has data for. */
export function dataStart(meta: Meta, metric: Metric): Day | null {
  const days = basesOf(meta, metric).flatMap((b) => meta.tables.find((t) => t.id === b.tableId)?.firstDay ?? []);
  return days.length ? Math.max(...days) : null;
}

export type PointState = 'ok' | 'partial' | 'missing';
export type Point = Range & { value: number | null; state: PointState };

/**
 * A missing day has no rows in the table at all; a real zero has rows, but
 * none that match. A partial point holds a day that isn't over, or a week or
 * month that the range or the data cuts short.
 */
export function points(
  s: Series,
  keys: string[],
  range: Range,
  grain: Grain,
  weekStart: number,
  partial: (day: Day) => boolean
): Point[] {
  return bins(range, grain, weekStart).map(({ from, to, whole }) => {
    let have = 0;
    let part = !whole;
    for (let d = from; d <= to; d++) {
      const i = d - s.from;
      if (i >= 0 && i < s.days && s.present[i]) {
        have++;
        if (partial(d)) part = true;
      } else if (grain !== 'day') part = true;
    }
    if (!have) return { from, to, value: null, state: 'missing' };
    return { from, to, value: sumOfKeys(s, keys, { from, to }), state: part ? 'partial' : 'ok' };
  });
}

/** Biggest groups first; everything past `max` becomes one remainder. */
export function rankKeys(s: Series, max = 6): { shown: string[]; rest: string[] } {
  const whole = { from: s.from, to: s.from + s.days - 1 };
  const size = (k: string) => Math.abs(topIn(s, k, whole));
  const keys = s.keys.filter((k) => k !== REST).sort((a, b) => size(b) - size(a) || (a < b ? -1 : 1));
  const shown = keys.length <= max ? keys : keys.slice(0, max);
  return { shown, rest: s.keys.filter((k) => !shown.includes(k)) };
}

/** The chart type Plotline picks when nobody has chosen one. */
export function autoType(metric: Metric, count: number, split: string | null, groups: number) {
  if (count > 1) return 'funnel' as const;
  if (!split) return 'line' as const;
  if (metric.def.kind === 'ratio' || (metric.def.kind === 'base' && metric.def.agg !== 'sum' && metric.def.agg !== 'count'))
    return groups > 6 ? ('table' as const) : ('multiples' as const);
  if (groups > 8) return 'table' as const;
  return groups <= 4 ? ('stacked' as const) : ('multiples' as const);
}

export const clampRange = (r: Range, first: Day, last: Day): Range => {
  const len = Math.min(rangeLength(r), last - first + 1);
  const from = Math.min(Math.max(r.from, first), last - len + 1);
  return { from, to: from + len - 1 };
};
