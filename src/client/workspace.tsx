import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { toast } from 'sonner';
import { dayInZone, type Day, type Range } from '~/core/dates';
import { basesOf, isDistinct, toSeries, type Series } from '~/core/metrics';
import { roleRank, type Chart, type DailyAnswer, type Filter, type HoursAnswer, type Metric, type Role, type TotalsAnswer, type WorkspaceMeta } from '~/core/types';
import type { OpInput, OpName, OpOutput } from '~/server/ops';
import type { Ask, DailyReply, HoursReply, Store, TotalsReply } from './ask';

type Workspace = {
  store: Store;
  meta: WorkspaceMeta;
  /** Goes up when data changes, so old answers are dropped. */
  version: number;
  refresh: (what?: 'data' | 'all') => Promise<void>;
  /** Filters shared by the page, from the URL. */
  filters: Filter[];
  setFilters: (f: Filter[]) => void;
  /** On a shared link: the categories a visitor may filter by. Otherwise null. */
  allowed: string[] | null;
};
const Context = createContext<Workspace | null>(null);
export const WorkspaceProvider = ({ value, children }: { value: Workspace; children: ReactNode }) => <Context value={value}>{children}</Context>;
export function useWorkspace() {
  const w = useContext(Context);
  if (!w) throw new Error('WorkspaceProvider is missing.');
  return w;
}
export const useMetric = (id: string): Metric | undefined => useWorkspace().meta.metrics.find((m) => m.id === id);
export function useCan(role: Role) {
  const { meta, store } = useWorkspace();
  return store.mode !== 'shared' && roleRank[meta.role] >= roleRank[role];
}

/** Runs an action, refreshes what it changed, and shows an error in place. */
export function useAction() {
  const { store, refresh } = useWorkspace();
  return useCallback(
    async <K extends OpName>(op: K, input: OpInput<K>, o: { quiet?: boolean; done?: string } = {}): Promise<OpOutput<K> | null> => {
      try {
        const out = await store.call(op, input);
        if (/^(table|import|rows|workspace)\./.test(op)) await refresh('data');
        else if (!/^(share|key|invite|member)|email/.test(op)) await refresh('all');
        if (o.done) toast(o.done);
        return (out ?? ({} as OpOutput<K>)) as OpOutput<K>;
      } catch (e) {
        if (o.quiet) throw e;
        toast.error((e as Error).message);
        return null;
      }
    },
    [store, refresh]
  );
}

export type Subject = { metricId: string; split?: string | null; filters?: Filter[]; chart?: Chart | null };
const askOf = (s: Subject, page: Filter[], q: Ask['q'], ranges: Range[] = []): Ask => ({
  chart: s.chart ?? null, metricId: s.metricId, split: s.split ?? null, filters: s.filters ?? page, q, ranges
});

function useAsk<T>(ask: Ask, on: boolean) {
  const { store, meta, version } = useWorkspace();
  const metric = meta.metrics.find((m) => m.id === ask.metricId);
  // The definitions are part of the key: editing a metric asks again.
  const defs = metric && [metric.def, ...basesOf(meta, metric)];
  return useQuery({
    queryKey: ['ask', store.mode, meta.id, version, defs, ask.chart?.filters, ask],
    queryFn: () => store.ask(ask) as Promise<T>,
    enabled: on,
    staleTime: Infinity,
    retry: false,
    placeholderData: (old) => old
  });
}

/** A metric for every day of the data, so moving the range needs no request. */
export function useSeries(s: Subject): { series: Series | null; error: Error | null; retry: () => void } {
  const { filters } = useWorkspace();
  const r = useAsk<DailyReply>(askOf(s, filters, 'daily'), true);
  const data = r.data;
  const series = useMemo(() => (data ? toSeries(data.measure, data.top as DailyAnswer, data.bottom as DailyAnswer | null) : null), [data]);
  return { series, error: r.error, retry: r.refetch };
}
export function useTotals(s: Subject, ranges: Range[], on = true) {
  const { filters } = useWorkspace();
  const r = useAsk<TotalsReply>(askOf(s, filters, 'totals', ranges), on);
  return { reply: r.data as { measure: Series['measure']; top: TotalsAnswer; bottom: TotalsAnswer | null } | undefined, error: r.error, stale: r.isPlaceholderData, retry: r.refetch };
}
export function useHours(s: Subject) {
  const { filters } = useWorkspace();
  const r = useAsk<HoursReply>(askOf(s, filters, 'hours'), true);
  return { reply: r.data as { measure: Series['measure']; top: HoursAnswer; bottom: HoursAnswer | null } | undefined, error: r.error, retry: r.refetch };
}
export function useAskMany() {
  const { store, meta, version } = useWorkspace();
  const client = useQueryClient();
  return useCallback(
    (s: Subject, ranges: Range[]) => {
      const ask = askOf(s, [], 'totals', ranges);
      return client.fetchQuery({ queryKey: ['ask', store.mode, meta.id, version, 'many', meta.metrics.find((m) => m.id === s.metricId)?.def, ask], queryFn: () => store.ask(ask) as Promise<TotalsReply>, staleTime: Infinity });
    },
    [client, store, meta, version]
  );
}

/** A day is partial while it is still today, or when its table says so. */
export function partialTest(meta: WorkspaceMeta, metric: Metric | undefined): (d: Day) => boolean {
  const today = dayInZone(Date.now(), meta.timeZone).day;
  const marked = new Set(metric ? basesOf(meta, metric).map((b) => meta.tables.find((t) => t.id === b.tableId)?.partialDay) : []);
  return (d) => d >= today || marked.has(d);
}
/** The first day of data, the last one, and the last one that is over. */
export function dataSpan(meta: WorkspaceMeta) {
  const has = meta.tables.filter((t) => t.firstDay !== null);
  if (!has.length) return null;
  const today = dayInZone(Date.now(), meta.timeZone).day;
  const first = Math.min(...has.map((t) => t.firstDay!));
  const last = Math.max(...has.map((t) => t.lastDay!));
  const whole = Math.max(...has.map((t) => (t.lastDay === t.partialDay || t.lastDay! >= today ? Math.min(t.lastDay!, today) - 1 : t.lastDay!)));
  return { first, last, whole: Math.max(first, whole) };
}
export const isDistinctSeries = (s: Series) => isDistinct(s.measure);
