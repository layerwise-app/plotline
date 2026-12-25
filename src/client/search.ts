import { z } from 'zod';
import { isoDay, parseDay, type Compare, type Range } from '~/core/dates';
import type { Filter } from '~/core/types';

/** What a link to any screen carries: dates, comparison, step, and filters. */
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().catch(undefined);
const text = z.string().max(80).optional().catch(undefined);
export const pageSearch = z.object({
  from: day,
  to: day,
  vs: z.string().regex(/^(previous|year|\d{4}-\d{2}-\d{2}\.\.\d{4}-\d{2}-\d{2})$/).optional().catch(undefined),
  step: z.enum(['day', 'week', 'month']).optional().catch(undefined),
  f: z
    .array(z.object({ column: z.string().max(80), values: z.array(z.string().max(200)).max(200), not: z.boolean().optional() }))
    .max(12)
    .optional()
    .catch(undefined),
  /** Metric, split, and chart type, for Overview and Explore. */
  m: text,
  s: text,
  type: z.enum(['line', 'bars', 'stacked', 'multiples', 'heat', 'table']).optional().catch(undefined),
  tab: z.enum(['tables', 'metrics', 'imports', 'keys']).optional().catch(undefined)
});
export type PageSearch = z.output<typeof pageSearch>;

/** `usual` is the comparison a page opens with; links leave it out. */
export function readCompare(vs: string | undefined, usual: 'previous' | 'year' = 'previous'): Compare {
  if (vs === 'year' || vs === 'previous') return { kind: vs };
  const [a, b] = (vs ?? '').split('..').map((x) => parseDay(x));
  return a !== null && b !== null && a !== undefined && b !== undefined && b >= a ? { kind: 'range', from: a, to: b } : { kind: usual };
}
export const writeCompare = (c: Compare, usual: 'previous' | 'year' = 'previous') => (c.kind === usual ? undefined : c.kind === 'range' ? `${isoDay(c.from)}..${isoDay(c.to)}` : c.kind);
export function readRange(s: { from?: string; to?: string }): Range | null {
  const a = s.from ? parseDay(s.from) : null;
  const b = s.to ? parseDay(s.to) : null;
  return a !== null && b !== null && b >= a ? { from: a, to: b } : null;
}
export const someFilters = (f: Filter[]) => (f.length ? f : undefined);
