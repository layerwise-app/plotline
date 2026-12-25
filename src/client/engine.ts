import { config } from '~/config';
import {
  REST, type Answer, type DailyAnswer, type Filter, type Part, type Query, type RowIn, type RowsAnswer, type RowsQuery, type TableDef, type TotalsAnswer
} from '~/core/types';

/**
 * Try mode's rows, kept by column so 200,000 of them filter in milliseconds.
 * It answers the same questions as `src/server/data.ts`; a test compares them.
 */
export type Columns = {
  count: number;
  id: Int32Array;
  day: Int32Array;
  hour: Int8Array; // -1 is none
  at: Float64Array; // NaN is none
  c: { values: string[]; codes: Uint32Array }[];
  n: Float64Array[]; // NaN is empty
  /** Position in `imports`, and in `removed` the same plus 1; 0 is live. */
  from: Uint32Array;
  removed: Uint32Array;
  imports: string[];
  nextId: number;
};

export const emptyColumns = (cats: number, nums: number): Columns => ({
  count: 0, id: new Int32Array(0), day: new Int32Array(0), hour: new Int8Array(0), at: new Float64Array(0),
  c: Array.from({ length: cats }, () => ({ values: [], codes: new Uint32Array(0) })),
  n: Array.from({ length: nums }, () => new Float64Array(0)),
  from: new Uint32Array(0), removed: new Uint32Array(0), imports: [], nextId: 1
});

type Typed = Int32Array | Int8Array | Float64Array | Uint32Array;
const grow = <T extends Typed>(a: T, size: number): T => {
  const b = new (a.constructor as new (n: number) => T)(size);
  b.set(a as never);
  return b;
};
export function importIndex(t: Columns, importId: string) {
  const i = t.imports.indexOf(importId);
  return i >= 0 ? i : t.imports.push(importId) - 1;
}

export function append(t: Columns, rows: RowIn[], importId: string): Columns {
  const size = t.count + rows.length;
  const imp = importIndex(t, importId);
  const next: Columns = {
    ...t, count: size, id: grow(t.id, size), day: grow(t.day, size), hour: grow(t.hour, size), at: grow(t.at, size),
    c: t.c.map((x) => ({ values: x.values, codes: grow(x.codes, size) })), n: t.n.map((x) => grow(x, size)),
    from: grow(t.from, size), removed: grow(t.removed, size), nextId: t.nextId + rows.length
  };
  const maps = next.c.map((x) => new Map(x.values.map((v, i) => [v, i])));
  rows.forEach((r, k) => {
    const i = t.count + k;
    next.id[i] = t.nextId + k;
    next.day[i] = r.day;
    next.hour[i] = r.hour ?? -1;
    next.at[i] = r.at ?? NaN;
    next.from[i] = imp;
    r.c.forEach((v, j) => {
      let code = maps[j].get(v);
      if (code === undefined) {
        code = next.c[j].values.push(v) - 1;
        maps[j].set(v, code);
      }
      next.c[j].codes[i] = code;
    });
    r.n.forEach((v, j) => (next.n[j][i] = v ?? NaN));
  });
  return next;
}

/** Keeps only the rows a test accepts. */
export function keepRows(t: Columns, keep: (i: number) => boolean): Columns {
  const idx: number[] = [];
  for (let i = 0; i < t.count; i++) if (keep(i)) idx.push(i);
  const pick = <T extends Typed>(a: T): T => {
    const b = new (a.constructor as new (n: number) => T)(idx.length);
    for (let i = 0; i < idx.length; i++) b[i] = a[idx[i]];
    return b;
  };
  return {
    ...t, count: idx.length, id: pick(t.id), day: pick(t.day), hour: pick(t.hour), at: pick(t.at),
    c: t.c.map((x) => ({ values: x.values, codes: pick(x.codes) })), n: t.n.map(pick), from: pick(t.from), removed: pick(t.removed)
  };
}

const slotIndex = (def: TableDef, slot: string) => def.columns.filter((c) => c.id[0] === slot[0]).findIndex((c) => c.id === slot);

function matcher(def: TableDef, t: Columns, filters: Filter[]) {
  const tests = filters.map((f) => {
    const col = t.c[slotIndex(def, f.column)];
    const want = new Set(f.values);
    const ok = Uint8Array.from(col.values, (v) => (want.has(v) !== Boolean(f.not) ? 1 : 0));
    return { codes: col.codes, ok };
  });
  return (i: number) => {
    if (t.removed[i]) return false;
    for (const x of tests) if (!x.ok[x.codes[i]]) return false;
    return true;
  };
}

type Acc = { v: number; seen: Set<number> | null };
function reader(def: TableDef, t: Columns, p: Part) {
  const num = p.agg === 'sum' || p.agg === 'filled' ? t.n[slotIndex(def, p.column!)] : null;
  const cat = p.agg === 'distinct' ? t.c[slotIndex(def, p.column!)] : null;
  const make = (): Acc => ({ v: 0, seen: cat ? new Set() : null });
  const add = (a: Acc, i: number) => {
    if (p.agg === 'count') a.v++;
    else if (cat) {
      if (cat.values[cat.codes[i]] !== '') a.seen!.add(cat.codes[i]);
      a.v = a.seen!.size;
    } else if (!Number.isNaN(num![i])) a.v += p.agg === 'sum' ? num![i] : 1;
  };
  return { make, add };
}

const byText = (a: { key: string }, b: { key: string }) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);

export function answer(def: TableDef, t: Columns, query: Query): Answer {
  const p = query.part;
  const ok = matcher(def, t, p.filters);
  const { make, add } = reader(def, t, p);
  const split = p.split ? t.c[slotIndex(def, p.split)] : null;
  const LIMIT = config.groupsPerSplit;

  if (query.q === 'hours') {
    const cells = new Map<number, Acc>();
    for (let i = 0; i < t.count; i++) {
      if (t.hour[i] < 0 || !ok(i)) continue;
      const k = t.day[i] * 24 + t.hour[i];
      let a = cells.get(k);
      if (!a) cells.set(k, (a = make()));
      add(a, i);
    }
    return { cells: [...cells].sort((a, b) => a[0] - b[0]).map(([k, a]) => [Math.floor(k / 24), k % 24, a.v]) };
  }

  if (query.q === 'totals') {
    const all = query.ranges.map(make);
    const rows = query.ranges.map(() => 0);
    const groups = new Map<number, Acc[]>();
    for (let i = 0; i < t.count; i++) {
      const d = t.day[i];
      let hit = false;
      for (const r of query.ranges) if (d >= r.from && d <= r.to) hit = true;
      if (!hit || !ok(i)) continue;
      let g: Acc[] | undefined;
      if (split) {
        g = groups.get(split.codes[i]);
        if (!g) groups.set(split.codes[i], (g = query.ranges.map(make)));
      }
      query.ranges.forEach((r, k) => {
        if (d < r.from || d > r.to) return;
        rows[k]++;
        add(all[k], i);
        if (g) add(g[k], i);
      });
    }
    const size = (v: number[]) => (v.length > 1 ? Math.max(Math.abs(v[0] - v[1]), Math.abs(v[0])) : Math.abs(v[0]));
    const list = [...groups].map(([code, a]) => ({ key: split!.values[code], v: a.map((x) => x.v) }));
    list.sort((a, b) => size(b.v) - size(a.v) || byText(a, b));
    const out: TotalsAnswer = { all: all.map((a) => a.v), rows, groups: list.slice(0, LIMIT), folded: Math.max(0, list.length - LIMIT) };
    return out;
  }

  let from = Infinity;
  let to = -Infinity;
  for (let i = 0; i < t.count; i++)
    if (!t.removed[i]) {
      if (t.day[i] < from) from = t.day[i];
      if (t.day[i] > to) to = t.day[i];
    }
  if (to < from) return { from: 0, days: 0, groups: [], present: [] } satisfies DailyAnswer;
  const days = to - from + 1;
  const present = new Array<number>(days).fill(0);
  let folded: Uint8Array | null = null;
  if (split && split.values.length > LIMIT) {
    const sizes = new Map<number, Acc>();
    for (let i = 0; i < t.count; i++) {
      if (!ok(i)) continue;
      let a = sizes.get(split.codes[i]);
      if (!a) sizes.set(split.codes[i], (a = make()));
      add(a, i);
    }
    const order = [...sizes].map(([code, a]) => ({ code, key: split.values[code], v: Math.abs(a.v) })).sort((a, b) => b.v - a.v || byText(a, b));
    folded = new Uint8Array(split.values.length);
    for (const x of order.slice(LIMIT)) folded[x.code] = 1;
  }
  const groups = new Map<string, Acc[]>();
  for (let i = 0; i < t.count; i++) {
    if (t.removed[i]) continue;
    const d = t.day[i] - from;
    present[d]++;
    if (!ok(i)) continue;
    const key = split ? (folded?.[split.codes[i]] ? REST : split.values[split.codes[i]]) : '';
    let g = groups.get(key);
    if (!g) groups.set(key, (g = new Array(days)));
    add((g[d] ??= make()), i);
  }
  return {
    from, days, present,
    groups: [...groups].map(([key, g]) => ({ key, v: Array.from({ length: days }, (_, d) => g[d]?.v ?? 0) })).sort(byText)
  } satisfies DailyAnswer;
}

const PAGE = 50;
export function listRows(def: TableDef, t: Columns, q: RowsQuery): RowsAnswer {
  const ok = matcher(def, t, q.filters);
  const s = q.search.trim().toLowerCase();
  const hits = s ? t.c.map((c) => Uint8Array.from(c.values, (v) => (v.toLowerCase().includes(s) ? 1 : 0))) : null;
  const found: number[] = [];
  for (let i = 0; i < t.count; i++) {
    if (q.range && (t.day[i] < q.range.from || t.day[i] > q.range.to)) continue;
    if (!ok(i) || (hits && !hits.some((h, k) => h[t.c[k].codes[i]]))) continue;
    found.push(i);
  }
  found.sort((a, b) => t.day[b] - t.day[a] || t.id[b] - t.id[a]);
  return {
    total: found.length,
    pageSize: PAGE,
    rows: found.slice(q.page * PAGE, (q.page + 1) * PAGE).map((i) => ({
      id: t.id[i], day: t.day[i], hour: t.hour[i] < 0 ? null : t.hour[i], at: Number.isNaN(t.at[i]) ? null : t.at[i],
      c: t.c.map((c) => c.values[c.codes[i]]), n: t.n.map((n) => (Number.isNaN(n[i]) ? null : n[i]))
    }))
  };
}
export function span(t: Columns) {
  let rows = 0;
  let first: number | null = null;
  let last: number | null = null;
  let hours = false;
  for (let i = 0; i < t.count; i++) {
    if (t.removed[i]) continue;
    rows++;
    if (first === null || t.day[i] < first) first = t.day[i];
    if (last === null || t.day[i] > last) last = t.day[i];
    if (t.hour[i] >= 0) hours = true;
  }
  return { rows, first, last, hours };
}
