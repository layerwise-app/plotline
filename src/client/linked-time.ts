import { useEffect, useMemo } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { isoDay, type Range } from '~/core/dates';
import type { WorkspaceMeta } from '~/core/types';
import { readCompare, readRange, writeCompare, type PageSearch } from './search';
import { TimeStore } from './time';
import { dataSpan } from './workspace';

type Dates = Pick<PageSearch, 'from' | 'to' | 'vs' | 'step'>;

/**
 * The page's clock, kept in step with the address bar in both directions.
 * `against` is the comparison it opens with when the link names none.
 */
export function useLinkedTime(meta: WorkspaceMeta, search: Dates, owner: unknown, against: 'previous' | 'year' = 'previous'): TimeStore {
  const navigate = useNavigate();
  const span = dataSpan(meta);
  const [first, last, whole] = span ? [span.first, span.last, span.whole] : [0, 0, 0];
  const time = useMemo(() => {
    const today = Math.floor(Date.now() / 86_400_000);
    const s = span ?? { first: today - 55, last: today, whole: today };
    const usual: Range = { from: s.whole - 55, to: s.whole };
    return new TimeStore({ first: s.first, last: s.last, range: readRange(search) ?? usual, compare: readCompare(search.vs, against), grain: search.step ?? 'auto' });
    // A new clock only when data first appears; later changes update it below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [owner, span === null]);
  useEffect(() => {
    if (last) time.set({ first, last });
  }, [time, first, last]);

  // Links and the back button move the ruler; the ruler writes the link.
  const linked = `${search.from}|${search.to}|${search.vs}|${search.step}`;
  useEffect(() => {
    const usual: Range = { from: whole - 55, to: whole };
    if (last) time.set({ range: readRange(search) ?? usual, compare: readCompare(search.vs, against), grain: search.step ?? 'auto' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linked, time]);
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const write = () => {
      clearTimeout(id);
      id = setTimeout(() => {
        if (time.dragging) return write();
        const { range, compare, grain } = time.state;
        const usual = range.to === whole && range.from === Math.max(first, whole - 55);
        void navigate({
          to: '.',
          replace: true,
          resetScroll: false,
          search: (p: PageSearch) => ({ ...p, from: usual ? undefined : isoDay(range.from), to: usual ? undefined : isoDay(range.to), vs: writeCompare(compare, against), step: grain === 'auto' ? undefined : grain })
        } as never);
      }, 250);
    };
    const stop = time.watchState(write);
    return () => (stop(), clearTimeout(id));
  }, [time, navigate, first, whole, against]);
  return time;
}
