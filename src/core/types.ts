import type { Day, Grain, Range } from './dates';

export type Role = 'owner' | 'editor' | 'viewer';
export const roleRank: Record<Role, number> = { viewer: 0, editor: 1, owner: 2 };

/** Slots keep columns stable when they are renamed: c1–c12 and n1–n12. */
export type ColumnKind = 'category' | 'number' | 'decimal' | 'money';
export type Column = {
  id: string;
  name: string;
  kind: ColumnKind;
  /** Decimal places kept. Values are stored as integers times 10^scale. */
  scale: number;
};
export type TableDef = {
  id: string;
  name: string;
  dateName: string;
  columns: Column[];
  /** The category slot that identifies a row, used by "update by key". */
  keyColumn: string | null;
  /** A day known to be incomplete, besides today. */
  partialDay: Day | null;
  rows: number;
  firstDay: Day | null;
  lastDay: Day | null;
  hasHours: boolean;
};

export type Filter = { column: string; values: string[]; not?: boolean };

export type Agg = 'sum' | 'count' | 'average' | 'distinct';
export type MetricDef =
  | {
      kind: 'base';
      tableId: string;
      agg: Agg;
      column: string | null;
      filters: Filter[];
    }
  | { kind: 'ratio'; top: string; bottom: string };
export type Unit = 'number' | 'money' | 'percent';
export type Metric = {
  id: string;
  name: string;
  meaning: string;
  unit: Unit;
  upIsGood: boolean;
  followed: boolean;
  position: number;
  def: MetricDef;
};

export type ChartType =
  | 'line'
  | 'bars'
  | 'stacked'
  | 'multiples'
  | 'funnel'
  | 'heat'
  | 'table';
export type Chart = {
  id: string;
  title: string;
  /** `auto` lets Plotline choose from the metric and the split. */
  type: ChartType | 'auto';
  metricIds: string[];
  /** Splits and filters use column names, so they work across tables. */
  split: string | null;
  filters: Filter[];
  grain: Grain | 'auto';
  w: 2 | 3 | 4 | 6;
  h: 1 | 2;
};
export type Dashboard = {
  id: string;
  name: string;
  about: string;
  position: number;
  charts: Chart[];
};
export type Note = {
  id: string;
  from: Day;
  to: Day;
  text: string;
  author: string;
};

export type ImportMode = 'add' | 'replace' | 'update' | 'delete';
export type ImportRecord = {
  id: string;
  tableId: string;
  tableName: string;
  mode: ImportMode;
  source: 'csv' | 'api' | 'sample' | 'app';
  fileName: string;
  status: 'open' | 'done' | 'undone';
  added: number;
  removed: number;
  skipped: number;
  by: string;
  at: number;
};

/** Something that stopped partway. None of its rows count yet. */
export type Unfinished =
  | { kind: 'sample'; have: number; parts: number }
  | { kind: 'csv'; id: string; fingerprint: string | null; fileName: string; tableName: string; have: number; parts: number; by: string };

export type WorkspaceMeta = {
  id: string;
  name: string;
  timeZone: string;
  weekStart: number;
  role: Role;
  tables: TableDef[];
  metrics: Metric[];
  dashboards: Dashboard[];
  notes: Note[];
  unfinished: Unfinished[];
};

/** One row on its way in. Categories and numbers are in slot order. */
export type RowIn = {
  day: Day;
  hour: number | null;
  at: number | null;
  c: string[];
  n: (number | null)[];
};
export type RowOut = RowIn & { id: number };

/** The smallest question a store answers. Everything else is built on these. */
export type Part = {
  tableId: string;
  agg: 'sum' | 'count' | 'filled' | 'distinct';
  column: string | null;
  filters: Filter[]; // by slot
  split: string | null; // by slot
};
export type DailyAnswer = {
  from: Day;
  days: number;
  groups: { key: string; v: number[] }[];
  /** Rows in the whole table per day. 0 means the day is missing. */
  present: number[];
};
export type TotalsAnswer = {
  /** One list of totals per range, in the order asked. */
  groups: { key: string; v: number[] }[];
  /** The totals for all groups together. */
  all: number[];
  /** How many small groups were folded into the remainder. */
  folded: number;
  /** Rows matched per range. */
  rows: number[];
};
export type HoursAnswer = { cells: [day: Day, hour: number, v: number][] };
export type Query =
  | { q: 'daily'; part: Part }
  | { q: 'totals'; part: Part; ranges: Range[] }
  | { q: 'hours'; part: Part };
export type Answer = DailyAnswer | TotalsAnswer | HoursAnswer;
export type RowsQuery = {
  tableId: string;
  range: Range | null;
  filters: Filter[];
  search: string;
  page: number;
};
export type RowsAnswer = { rows: RowOut[]; total: number; pageSize: number };
/** The label of the group that holds everything not listed. */
export const REST = '\uE000rest';
