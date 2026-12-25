import { useQuery } from '@tanstack/react-query';
import { explain, type Explanation } from '~/core/explain';
import type { Range } from '~/core/dates';
import { dataStart, splitsOf, type Measure } from '~/core/metrics';
import type { Filter, Metric } from '~/core/types';
import { useAskMany, useWorkspace } from './workspace';

export type Change = { metric: Metric; measure: Measure; split: string | null; x: Explanation };
/** How big a change is next to the numbers themselves, from 0 to 1 or 2. */
export const weight = (x: Explanation) => Math.abs(x.cur - x.prev) / Math.max(1e-9, Math.abs(x.cur), Math.abs(x.prev));

/**
 * The largest changes among some metrics, each with the split that says the
 * most about it. Plain arithmetic: compare, rank, and split.
 */
export function useChanges(metrics: Metric[], ranges: [Range, Range], filters: Filter[], limit: number, on = true) {
  const { meta, store, version } = useWorkspace();
  const ask = useAskMany();
  return useQuery({
    queryKey: ['changes', store.mode, meta.id, version, metrics.map((m) => [m.id, m.def]), ranges, filters, limit],
    enabled: on && metrics.length > 0,
    staleTime: Infinity,
    placeholderData: (old) => old,
    queryFn: async (): Promise<Change[]> => {
      const totals = await Promise.all(
        metrics.map(async (metric): Promise<Change | null> => {
          const start = dataStart(meta, metric);
          if (start === null || start > ranges[1].from) return null;
          const r = await ask({ metricId: metric.id, filters }, ranges).catch(() => null);
          const x = r && explain(r.measure, r.top, r.bottom);
          return x && r ? { metric, measure: r.measure, split: null, x } : null;
        })
      );
      const top = totals
        .filter((c): c is Change => c !== null && c.x.totalUnits !== 0 && !c.measure.missing.length && weight(c.x) >= 0.03)
        .sort((a, b) => weight(b.x) - weight(a.x))
        .slice(0, limit);
      return Promise.all(
        top.map(async (c) => {
          const splits = await Promise.all(
            splitsOf(meta, c.metric).map(async (split) => {
              const r = await ask({ metricId: c.metric.id, split, filters }, ranges).catch(() => null);
              const x = r && explain(r.measure, r.top, r.bottom);
              return x && r ? { ...c, measure: r.measure, split, x } : null;
            })
          );
          return splits.reduce<Change>((a, b) => (b && (!a.split || b.x.focus > a.x.focus + 1e-6) ? b : a), c);
        })
      );
    }
  });
}
