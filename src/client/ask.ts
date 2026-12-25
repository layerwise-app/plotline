import type { Range } from '~/core/dates';
import { measure, type Measure } from '~/core/metrics';
import type { Answer, Chart, DailyAnswer, Filter, HoursAnswer, Query, TotalsAnswer, WorkspaceMeta } from '~/core/types';
import type { OpInput, OpName, OpOutput } from '~/server/ops';

/** A question about one metric, as a chart or a panel asks it. */
export type Ask = {
  /** The chart it belongs to; shared links only answer for their own charts. */
  chart: Chart | null;
  metricId: string;
  split: string | null;
  /** Filters by category name, besides the chart's own. */
  filters: Filter[];
  q: Query['q'];
  ranges: Range[];
};
export type Reply<A extends Answer = Answer> = { measure: Measure; top: A; bottom: A | null };
export type DailyReply = Reply<DailyAnswer>;
export type TotalsReply = Reply<TotalsAnswer>;
export type HoursReply = Reply<HoursAnswer>;

export type StoreMode = 'live' | 'try' | 'shared';
export interface Store {
  mode: StoreMode;
  /** Runs a workspace action. Errors carry a message for the reader. */
  call<K extends OpName>(op: K, input: OpInput<K>): Promise<OpOutput<K>>;
  ask(ask: Ask): Promise<Reply>;
}

export class AppError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function askMeasure(meta: WorkspaceMeta, a: Pick<Ask, 'chart' | 'metricId' | 'split' | 'filters'>): Measure {
  const metric = meta.metrics.find((m) => m.id === a.metricId);
  const m = metric && measure(meta, metric, [...(a.chart?.filters ?? []), ...a.filters], a.split);
  if (!m) throw new AppError('This metric reads a table or a column that no longer exists.');
  return m;
}
export const askQueries = (m: Measure, a: Pick<Ask, 'q' | 'ranges'>): Query[] =>
  [m.top, ...(m.bottom ? [m.bottom] : [])].map((part) => (a.q === 'totals' ? { q: 'totals', part, ranges: a.ranges } : { q: a.q, part }));
