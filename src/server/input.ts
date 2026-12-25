import { z } from 'zod';
import { config } from '~/config';
import { isTimeZone } from '~/core/dates';

/** The shapes the server accepts. Text limits keep records small. */
export const id = z.string().regex(/^[\w-]{1,64}$/);
const name = (max = 80) => z.string().trim().min(1, 'A name is required.').max(max, `Keep names under ${max} characters.`);
const day = z.number().int().min(0).max(84_000);
export const range = z.object({ from: day, to: day }).refine((r) => r.to >= r.from, 'The end is before the start.');
export const filter = z.object({
  column: z.string().min(1).max(80),
  values: z.array(z.string().max(config.categoryLength)).max(200),
  not: z.boolean().optional()
});
const filters = z.array(filter).max(12);
export const column = z.object({
  id: z.string().regex(/^[cn]([1-9]|1[0-2])$/),
  name: name(60),
  kind: z.enum(['category', 'number', 'decimal', 'money']),
  scale: z.number().int().min(0).max(4)
});
export const tableInput = z.object({
  id: id.optional(),
  name: name(60),
  dateName: name(60),
  columns: z.array(column),
  keyColumn: z.string().nullable(),
  partialDay: day.nullable().default(null)
});
export const rowIn = z.object({
  day,
  hour: z.number().int().min(0).max(23).nullable(),
  at: z.number().int().nullable(),
  c: z.array(z.string().max(config.categoryLength)),
  n: z.array(z.number().int().nullable())
});
export const importInput = z
  .object({
    /** An existing table, or a new one that appears once its rows are in. */
    tableId: id.optional(),
    table: tableInput.omit({ id: true }).optional(),
    mode: z.enum(['add', 'replace', 'update']),
    fileName: z.string().max(200),
    mapped: z.array(z.string().max(3)).max(24),
    skipped: z.number().int().min(0),
    parts: z.number().int().min(1).max(1000),
    total: z.number().int().min(1),
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    zone: z.string().max(60).refine(isTimeZone).optional(),
    plan: z.string().max(20_000).default('{}'),
    /** Adds rows that were already added once. */
    again: z.boolean().default(false)
  })
  .refine((i) => Boolean(i.tableId) !== Boolean(i.table) && (i.tableId || i.mode === 'add'), 'Choose a table.');
export const metricInput = z.object({
  id: id.optional(),
  name: name(60),
  meaning: z.string().trim().max(200),
  unit: z.enum(['number', 'money', 'percent']),
  upIsGood: z.boolean(),
  followed: z.boolean(),
  position: z.number().int().min(0).max(10_000).optional(),
  def: z.discriminatedUnion('kind', [
    z.object({
      kind: z.literal('base'),
      tableId: id,
      agg: z.enum(['sum', 'count', 'average', 'distinct']),
      column: z.string().max(3).nullable(),
      filters
    }),
    z.object({ kind: z.literal('ratio'), top: id, bottom: id })
  ])
});
export const chartInput = z.object({
  id: z.string().max(64),
  title: z.string().trim().max(120),
  type: z.enum(['auto', 'line', 'bars', 'stacked', 'multiples', 'funnel', 'heat', 'table']),
  metricIds: z.array(id).min(1).max(6),
  split: z.string().max(80).nullable(),
  filters,
  grain: z.enum(['auto', 'day', 'week', 'month']),
  w: z.union([z.literal(2), z.literal(3), z.literal(4), z.literal(6)]),
  h: z.union([z.literal(1), z.literal(2)])
});
export const dashboardInput = z.object({
  id: id.optional(),
  name: name(),
  about: z.string().trim().max(200),
  charts: z.array(chartInput).max(24)
});
export const noteInput = z
  .object({ id: id.optional(), from: day, to: day, text: z.string().trim().min(1, 'Write a note first.').max(200) })
  .refine((n) => n.to >= n.from, 'The end is before the start.');
export const part = z.object({
  tableId: id,
  agg: z.enum(['sum', 'count', 'filled', 'distinct']),
  column: z.string().nullable(),
  filters: z.array(filter).max(24),
  split: z.string().nullable()
});
export const queries = z
  .array(
    z.discriminatedUnion('q', [
      z.object({ q: z.literal('daily'), part }),
      z.object({ q: z.literal('totals'), part, ranges: z.array(range).min(1).max(8) }),
      z.object({ q: z.literal('hours'), part })
    ])
  )
  .max(80);
export const rowsQuery = z.object({ tableId: id, range: range.nullable(), filters, search: z.string().max(100), page: z.number().int().min(0).max(100_000) });
export const workspaceInput = z.object({
  name: name(60),
  timeZone: z.string().max(60).refine(isTimeZone, 'Choose a time zone from the list.'),
  weekStart: z.number().int().min(0).max(6)
});
export const role = z.enum(['owner', 'editor', 'viewer']);
export const email = z.string().trim().toLowerCase().max(254).email('Enter a full email address.');
export const shareInput = z.object({
  id: id.optional(),
  dashboardId: id,
  /** Omitted keeps the current password; null removes it. */
  password: z.string().min(6, 'Use at least 6 characters.').max(100).nullable().optional(),
  expiresAt: z.number().int().nullable(),
  allowed: z.array(z.string().max(80)).max(24),
  fixed: filters
});
