import { env } from 'cloudflare:workers';
import { config } from '~/config';
import { zoneSegments } from '~/core/dates';
import {
  REST,
  type Answer,
  type DailyAnswer,
  type Filter,
  type HoursAnswer,
  type ImportMode,
  type Part,
  type Query,
  type RowIn,
  type RowsAnswer,
  type RowsQuery,
  type TableDef,
  type TotalsAnswer
} from '~/core/types';
import { UserError } from './errors';

/**
 * Rows and their daily summaries. Everything here writes both in one D1 batch,
 * which is one transaction, so a summary can't drift from its rows.
 */
export type Stmt = D1PreparedStatement;
export const sql = (text: string, ...params: (string | number | null)[]): Stmt =>
  env.DB.prepare(text).bind(...params);

const slots = (t: Pick<TableDef, 'columns'>) => ({
  c: t.columns.filter((x) => x.kind === 'category').map((x) => x.id),
  n: t.columns.filter((x) => x.kind !== 'category').map((x) => x.id)
});
const isSlot = (s: string) => /^[cn]([1-9]|1[0-2])$/.test(s);

/* ---------- Writing ---------- */

/** Computes summaries for the rows that match a condition. */
function insertDaily(table: Pick<TableDef, 'id' | 'columns'>, condition: string, params: string[]): Stmt {
  const { c, n } = slots(table);
  const slotList = ["SELECT '' AS slot", ...c.map((x) => `SELECT '${x}'`)].join(' UNION ALL ');
  const value = c.length ? `CASE s.slot ${c.map((x) => `WHEN '${x}' THEN r.${x}`).join(' ')} ELSE '' END` : `''`;
  return sql(
    `INSERT INTO daily (table_id, slot, day, value, rows${n.map((x) => `, s${x.slice(1)}, k${x.slice(1)}`).join('')})
     SELECT ?, s.slot, r.day, ${value} AS v, COUNT(*)${n.map((x) => `, COALESCE(SUM(r.${x}), 0), COUNT(r.${x})`).join('')}
     FROM data_row r CROSS JOIN (${slotList}) s
     WHERE r.table_id = ? AND ${condition} GROUP BY s.slot, r.day, v`,
    table.id, table.id, ...params
  );
}

/** Rebuilds the summaries of every day an import touched. */
function summarize(table: Pick<TableDef, 'id' | 'columns'>, importId: string, live = 'r.removed_by IS NULL', liveParams: string[] = []): Stmt[] {
  const days = 'SELECT day FROM data_row WHERE import_id = ? UNION SELECT day FROM data_row WHERE removed_by = ?';
  return [
    sql(`DELETE FROM daily WHERE table_id = ? AND day IN (${days})`, table.id, importId, importId),
    insertDaily(table, `r.day IN (${days}) AND ${live}`, [importId, importId, ...liveParams])
  ];
}

/**
 * D1 takes at most 2 MB in 1 parameter. A character is at most 3 bytes, so
 * rows travel in pieces of up to 600,000 characters of JSON.
 */
const pieceSize = 600_000;
/** Writes many rows per statement. With `open`, only while that import is unfinished. */
function insertRows(table: Pick<TableDef, 'id' | 'columns'>, importId: string, rows: RowIn[], open: boolean): Stmt[] {
  const { c, n } = slots(table);
  const fields = ['day', 'hour', 'at', ...c, ...n];
  const text =
    `INSERT INTO data_row (table_id, import_id, removed_by, ${fields.join(', ')})
     SELECT ?, ?, ?, ${fields.map((_, i) => `json_extract(value, '$[${i}]')`).join(', ')} FROM json_each(?)` +
    (open ? ` WHERE EXISTS (SELECT 1 FROM data_import WHERE id = ? AND status = 'open')` : '');
  const out: Stmt[] = [];
  let piece: string[] = [];
  let size = 0;
  const flush = () => {
    if (piece.length) out.push(sql(text, table.id, importId, open ? importId : null, `[${piece.join(',')}]`, ...(open ? [importId] : [])));
    piece = [];
    size = 0;
  };
  for (const r of rows) {
    const j = JSON.stringify([r.day, r.hour, r.at, ...r.c, ...r.n]);
    if (size + j.length > pieceSize) flush();
    piece.push(j);
    size += j.length + 1;
  }
  flush();
  return out;
}

/** Checks rows from the browser or an API request against the table. */
export function checkRows(table: Pick<TableDef, 'columns'>, rows: RowIn[], most: number) {
  const { c, n } = slots(table);
  if (rows.length > most) throw new UserError(`Send at most ${most.toLocaleString('en-US')} rows at a time.`);
  for (const r of rows) {
    const ok =
      Number.isInteger(r.day) && r.day >= 0 && r.day < 84_000 &&
      (r.hour === null || (Number.isInteger(r.hour) && r.hour >= 0 && r.hour < 24)) &&
      (r.at === null || Number.isSafeInteger(r.at)) &&
      r.c.length === c.length && r.n.length === n.length &&
      r.c.every((v) => typeof v === 'string' && v.length <= config.categoryLength) &&
      r.n.every((v) => v === null || (Number.isInteger(v) && Math.abs(v) <= config.largestStoredNumber));
    if (!ok) throw new UserError('A row does not fit the columns of this table.');
  }
}

export async function liveRows(workspaceId: string, exceptTable?: string): Promise<number> {
  const r = await sql(
    `SELECT COALESCE(SUM(d.rows), 0) AS n FROM daily d JOIN data_table t ON t.id = d.table_id
     WHERE t.workspace_id = ? AND d.slot = '' AND d.table_id <> ?`,
    workspaceId, exceptTable ?? ''
  ).first<{ n: number }>();
  return r?.n ?? 0;
}
export const tooMany = () =>
  new UserError(`A workspace holds up to ${config.rowsPerWorkspace.toLocaleString('en-US')} rows. Delete some data first.`);

const hoursFlag = (table: Pick<TableDef, 'id' | 'hasHours'>, rows: RowIn[]): Stmt[] =>
  !table.hasHours && rows.some((r) => r.hour !== null)
    ? [sql('UPDATE data_table SET has_hours = 1 WHERE id = ?', table.id)]
    : [];

type Import = { id: string; mode: ImportMode; mapped: string[]; parts: number; zone: string | null };

/**
 * Fails the whole transaction unless the condition holds when it runs. SQLite
 * has no plain way to do that, so it breaks a rule on purpose: a workspace
 * can't have an empty name.
 */
export const insist = (condition: string, ...params: (string | number)[]): Stmt =>
  sql(`INSERT INTO workspace (id, name, time_zone, week_start, created_at) SELECT '', NULL, '', 0, 0 WHERE NOT (${condition})`, ...params);
export const insisted = (e: unknown) => /NOT NULL constraint failed: workspace\.name/.test(String((e as Error)?.message ?? e));
const isDuplicate = (e: unknown) => /UNIQUE constraint/i.test(String((e as Error)?.message ?? e));

/**
 * Puts 1 part of an upload aside until it is finished. Its rows count nowhere
 * yet. The part's own key lets D1 refuse a repeat, rows and all, so sending a
 * part twice, or from 2 windows, never doubles it.
 */
export async function stagePart(table: Pick<TableDef, 'id' | 'columns' | 'hasHours'>, importId: string, part: number, rows: RowIn[]): Promise<'added' | 'repeated' | 'closed'> {
  checkRows(table, rows, config.rowsPerPart);
  try {
    const [first] = await env.DB.batch([
      sql(`INSERT INTO import_part (import_id, part) SELECT id, ? FROM data_import WHERE id = ? AND status = 'open'`, part, importId),
      ...insertRows(table, importId, rows, true),
      ...hoursFlag(table, rows)
    ]);
    return first.meta.changes ? 'added' : 'closed';
  } catch (e) {
    if (isDuplicate(e)) return 'repeated';
    throw e;
  }
}

/** Moves the days of rows with an exact time into a time zone. */
export const moveTimes = (tableId: string, span: { a: number; b: number }, zone: string, importId?: string): Stmt[] =>
  zoneSegments(span.a, span.b, zone).map((s) =>
    // Literals keep this integer division; bound numbers can arrive as floats.
    sql(
      `UPDATE data_row SET day = (at + ${s.offset * 60_000}) / 86400000, hour = ((at + ${s.offset * 60_000}) / 3600000) % 24
       WHERE table_id = ? AND at >= ? AND at < ?${importId ? ' AND import_id = ?' : ''}`,
      tableId, s.from, s.to, ...(importId ? [importId] : [])
    )
  );

/** What makes an upload's rows live, for 1 transaction. */
export function finishStatements(table: TableDef, imp: Pick<Import, 'id' | 'mode' | 'mapped'>, added: number): Stmt[] {
  const before: Stmt[] = [];
  if (imp.mode === 'replace')
    before.push(sql('UPDATE data_row SET removed_by = ? WHERE table_id = ? AND removed_by IS NULL AND import_id <> ?', imp.id, table.id, imp.id));
  if (imp.mode === 'update') {
    const key = table.keyColumn!;
    const keep = table.columns.map((c) => c.id).filter((c) => !imp.mapped.includes(c));
    if (keep.length)
      before.push(
        sql(
          `UPDATE data_row SET ${keep.map((k) => `${k} = o.${k}`).join(', ')}
           FROM (SELECT ${key} AS key, MAX(id), ${keep.join(', ')} FROM data_row WHERE table_id = ? AND removed_by IS NULL GROUP BY ${key}) AS o
           WHERE data_row.import_id = ? AND data_row.removed_by = ? AND o.key = data_row.${key}`,
          table.id, imp.id, imp.id
        )
      );
    before.push(
      sql(
        `UPDATE data_row SET removed_by = ? WHERE table_id = ? AND removed_by IS NULL AND import_id <> ?
         AND ${key} IN (SELECT ${key} FROM data_row WHERE import_id = ?)`,
        imp.id, table.id, imp.id, imp.id
      )
    );
  }
  return [
    ...before,
    sql('UPDATE data_row SET removed_by = NULL WHERE import_id = ? AND removed_by = ?', imp.id, imp.id),
    // The summaries are computed once, here, from the rows themselves.
    ...summarize(table, imp.id),
    sql('UPDATE data_table SET draft = 0 WHERE id = ?', table.id),
    sql(
      `UPDATE data_import SET status = 'done', plan = NULL, added = ?, removed = (SELECT COUNT(*) FROM data_row WHERE removed_by = ?) WHERE id = ?`,
      added, imp.id, imp.id
    )
  ];
}

/**
 * Makes an upload's rows live, all at once. Returns false when something else
 * finished it, removed it, or moved the time zone in the meantime.
 */
export async function commitImport(workspaceId: string, table: TableDef, imp: Import, zone: string): Promise<boolean> {
  const key = table.keyColumn;
  if (imp.mode === 'update' && (!key || !isSlot(key))) throw new UserError('Choose a key column for this table before updating by key.');
  const [held, reads] = await Promise.all([
    liveRows(workspaceId, imp.mode === 'replace' ? table.id : undefined),
    env.DB.batch<Record<string, number | null>>([
      sql('SELECT COUNT(*) AS n, MIN(at) AS a, MAX(at) AS b FROM data_row WHERE import_id = ?', imp.id),
      sql('SELECT COUNT(*) AS n FROM import_part WHERE import_id = ?', imp.id),
      ...(imp.mode === 'update'
        ? [sql(`SELECT COUNT(*) AS n FROM data_row WHERE table_id = ? AND removed_by IS NULL AND ${key} IN (SELECT ${key} FROM data_row WHERE import_id = ?)`, table.id, imp.id)]
        : [])
    ])
  ]);
  const [staged, parts, matched] = reads.map((r) => r.results[0]);
  if (parts.n! < imp.parts) throw new UserError('Some rows have not arrived yet. Finish the upload first.', 409);
  if (held + staged.n! - (matched?.n ?? 0) > config.rowsPerWorkspace) throw tooMany();
  const moved = imp.zone !== null && imp.zone !== zone && staged.a !== null && staged.b !== null;
  try {
    await env.DB.batch([
      insist(
        `EXISTS (SELECT 1 FROM data_import i JOIN workspace w ON w.id = i.workspace_id WHERE i.id = ? AND i.status = 'open' AND w.time_zone = ?)`,
        imp.id, zone
      ),
      ...(moved ? moveTimes(table.id, { a: staged.a!, b: staged.b! }, zone, imp.id) : []),
      ...finishStatements(table, imp, staged.n!)
    ]);
    return true;
  } catch (e) {
    if (insisted(e)) return false;
    throw e;
  }
}

/**
 * Adds one batch from the API. The unique index on (table, batch) makes D1
 * reject the whole transaction when the batch was already counted.
 */
export async function addBatch(
  workspaceId: string,
  table: TableDef,
  rows: RowIn[],
  batchId: string,
  importId: string,
  by: string
): Promise<{ duplicate: boolean }> {
  checkRows(table, rows, config.rowsPerRequest);
  const seen = await sql('SELECT 1 AS x FROM data_import WHERE table_id = ? AND batch_id = ?', table.id, batchId).first();
  if (seen) return { duplicate: true };
  if ((await liveRows(workspaceId)) + rows.length > config.rowsPerWorkspace) throw tooMany();
  try {
    await env.DB.batch([
      sql(
        `INSERT INTO data_import (id, workspace_id, table_id, mode, source, file_name, status, added, removed, skipped, mapped, batch_id, created_by, created_at)
         VALUES (?, ?, ?, 'add', 'api', '', 'done', ?, 0, 0, '[]', ?, ?, ?)`,
        importId, workspaceId, table.id, rows.length, batchId, by, Date.now()
      ),
      ...insertRows(table, importId, rows, false),
      ...hoursFlag(table, rows),
      ...summarize(table, importId)
    ]);
  } catch (e) {
    if (isDuplicate(e)) return { duplicate: true };
    throw e;
  }
  return { duplicate: false };
}

/** Takes rows out of the counts. They come back if the deletion is undone. */
export async function removeRows(table: TableDef, importId: string, ids: number[]) {
  await env.DB.batch([
    sql(
      'UPDATE data_row SET removed_by = ? WHERE table_id = ? AND removed_by IS NULL AND id IN (SELECT value FROM json_each(?))',
      importId, table.id, JSON.stringify(ids)
    ),
    ...summarize(table, importId),
    sql(
      `UPDATE data_import SET status = 'done', removed = (SELECT COUNT(*) FROM data_row WHERE removed_by = ?) WHERE id = ?`,
      importId, importId
    )
  ]);
}

/** Puts the table back as if the import had not happened. */
export async function undoImport(table: TableDef, importId: string) {
  const later = await sql(
    `SELECT i.file_name AS name FROM data_row r JOIN data_import i ON i.id = r.removed_by
     WHERE r.import_id = ? AND r.removed_by IS NOT NULL LIMIT 1`,
    importId
  ).first<{ name: string }>();
  if (later) throw new UserError('A later import changed these rows. Undo that one first.');
  await env.DB.batch([
    ...summarize(table, importId, `((r.removed_by IS NULL AND r.import_id <> ?) OR r.removed_by = ?)`, [importId, importId]),
    sql('DELETE FROM data_row WHERE import_id = ?', importId),
    sql('UPDATE data_row SET removed_by = NULL WHERE removed_by = ?', importId),
    sql(`UPDATE data_import SET status = 'undone', batch_id = NULL WHERE id = ?`, importId)
  ]);
}

/** Drops what can no longer be undone, and uploads nobody came back to. */
export function purge(workspaceId: string): Stmt[] {
  const old = Date.now() - config.undoHours * 3_600_000;
  const ids = (what: string, only = '') => `(SELECT ${what} FROM data_import WHERE workspace_id = ? AND created_at < ?${only})`;
  return [
    sql(`DELETE FROM data_row WHERE removed_by IN ${ids('id')}`, workspaceId, old),
    sql(`DELETE FROM data_table WHERE workspace_id = ? AND draft = 1 AND id IN ${ids('table_id', " AND status = 'open'")}`, workspaceId, workspaceId, old),
    sql(`DELETE FROM data_import WHERE workspace_id = ? AND created_at < ? AND status = 'open'`, workspaceId, old),
    sql('DELETE FROM sample_load WHERE workspace_id = ? AND created_at < ?', workspaceId, old)
  ];
}

export const dropTableRows = (tableIds: string): Stmt[] => [
  sql('DELETE FROM data_row WHERE table_id IN (SELECT value FROM json_each(?))', tableIds),
  sql('DELETE FROM daily WHERE table_id IN (SELECT value FROM json_each(?))', tableIds)
];

/** Rebuilds a whole table's summaries, after its instants moved to new days. */
export const resummarize = (table: TableDef): Stmt[] => [
  sql('DELETE FROM daily WHERE table_id = ?', table.id),
  insertDaily(table, 'r.removed_by IS NULL', [])
];

/* ---------- Reading ---------- */

function where(filters: Filter[], col: (slot: string) => string) {
  const text: string[] = [];
  const params: string[] = [];
  for (const f of filters) {
    text.push(`${col(f.column)} ${f.not ? 'NOT IN' : 'IN'} (SELECT value FROM json_each(?))`);
    params.push(JSON.stringify(f.values));
  }
  return { text: text.map((t) => ` AND ${t}`).join(''), params };
}

/** Where a part reads from: the summaries when they can answer it. */
function source(p: Part) {
  const touched = new Set([...p.filters.map((f) => f.column), ...(p.split ? [p.split] : []), ...(p.agg === 'distinct' ? [p.column!] : [])]);
  if (touched.size <= 1) {
    const slot = [...touched][0] ?? '';
    const w = where(p.filters, () => 'value');
    const n = p.column?.slice(1);
    return {
      from: 'daily',
      base: `table_id = ? AND slot = '${slot}'${w.text}`,
      params: [p.tableId, ...w.params],
      group: 'value',
      rows: 'rows',
      agg: (when: string | null) => {
        const x = { sum: `s${n}`, filled: `k${n}`, count: 'rows', distinct: '' }[p.agg];
        if (p.agg === 'distinct') return `COUNT(DISTINCT CASE WHEN value <> ''${when ? ` AND ${when}` : ''} THEN value END)`;
        return when ? `COALESCE(SUM(CASE WHEN ${when} THEN ${x} END), 0)` : `SUM(${x})`;
      }
    };
  }
  const w = where(p.filters, (s) => s);
  return {
    from: 'data_row',
    base: `table_id = ? AND removed_by IS NULL${w.text}`,
    params: [p.tableId, ...w.params],
    group: p.split ?? `''`,
    rows: '1',
    agg: (when: string | null) => {
      const x = { sum: p.column, filled: `${p.column} IS NOT NULL`, count: '1', distinct: '' }[p.agg];
      if (p.agg === 'distinct') return `COUNT(DISTINCT CASE WHEN ${p.column} <> ''${when ? ` AND ${when}` : ''} THEN ${p.column} END)`;
      return when ? `COALESCE(SUM(CASE WHEN ${when} THEN ${x} END), 0)` : `COALESCE(SUM(${x}), 0)`;
    }
  };
}

function checkPart(p: Part, tables: Map<string, TableDef>) {
  const t = tables.get(p.tableId);
  if (!t) throw new UserError('This table does not exist in this workspace.');
  const has = (id: string, category: boolean) =>
    isSlot(id) && t.columns.some((c) => c.id === id && (c.kind === 'category') === category);
  const ok =
    p.filters.every((f) => has(f.column, true)) &&
    (p.split === null || has(p.split, true)) &&
    (p.agg === 'count' || (p.column !== null && has(p.column, p.agg === 'distinct')));
  if (!ok) throw new UserError('This column does not exist in this table.');
}

const LIMIT = config.groupsPerSplit;

/** Answers many questions in one round trip. */
export async function runQueries(tables: TableDef[], queries: Query[]): Promise<Answer[]> {
  const byId = new Map(tables.map((t) => [t.id, t]));
  const statements: Stmt[] = [];
  const presentAt = new Map<string, number>();
  const plan = queries.map((query) => {
    const p = query.part;
    checkPart(p, byId);
    const s = source(p);
    const at = statements.length;
    if (query.q === 'daily') {
      if (p.split)
        statements.push(
          sql(
            `WITH top AS (SELECT g FROM (SELECT ${s.group} AS g, ${s.agg(null)} AS v FROM ${s.from} WHERE ${s.base} GROUP BY 1) ORDER BY ABS(v) DESC, g LIMIT ${LIMIT})
             SELECT day, CASE WHEN ${s.group} IN (SELECT g FROM top) THEN ${s.group} ELSE '${REST}' END AS k, ${s.agg(null)} AS v
             FROM ${s.from} WHERE ${s.base} GROUP BY 1, 2`,
            ...s.params, ...s.params
          )
        );
      else statements.push(sql(`SELECT day, '' AS k, ${s.agg(null)} AS v FROM ${s.from} WHERE ${s.base} GROUP BY 1`, ...s.params));
      if (!presentAt.has(p.tableId)) {
        presentAt.set(p.tableId, statements.length);
        statements.push(sql(`SELECT day, rows AS v FROM daily WHERE table_id = ? AND slot = '' ORDER BY day`, p.tableId));
      }
    } else if (query.q === 'totals') {
      const when = query.ranges.map((r) => `day BETWEEN ${Math.trunc(r.from)} AND ${Math.trunc(r.to)}`);
      const within = `(${when.join(' OR ')})`;
      const v = when.map((w, i) => `${s.agg(w)} AS v${i}`).join(', ');
      const n = when.map((w, i) => `COALESCE(SUM(CASE WHEN ${w} THEN ${s.rows} END), 0) AS r${i}`).join(', ');
      // A split part may still read one-category summaries, so the total does too.
      statements.push(sql(`SELECT ${v}, ${n} FROM ${s.from} WHERE ${s.base} AND ${within}`, ...s.params));
      if (p.split) {
        const order = when.length > 1 ? 'MAX(ABS(v0 - v1), ABS(v0))' : 'ABS(v0)';
        statements.push(
          sql(
            `SELECT *, COUNT(*) OVER () AS n FROM (SELECT ${s.group} AS g, ${v} FROM ${s.from} WHERE ${s.base} AND ${within} GROUP BY 1)
             ORDER BY ${order} DESC, g LIMIT ${LIMIT}`,
            ...s.params
          )
        );
      }
    } else {
      const w = where(p.filters, (x) => x);
      const x = { sum: `COALESCE(SUM(${p.column}), 0)`, filled: `COUNT(${p.column})`, count: 'COUNT(*)', distinct: `COUNT(DISTINCT NULLIF(${p.column}, ''))` }[p.agg];
      statements.push(
        sql(`SELECT day, hour, ${x} AS v FROM data_row WHERE table_id = ? AND removed_by IS NULL AND hour IS NOT NULL${w.text} GROUP BY 1, 2`, p.tableId, ...w.params)
      );
    }
    return { query, at };
  });
  if (!statements.length) return [];
  const results = await env.DB.batch<Record<string, number>>(statements);
  return plan.map(({ query, at }): Answer => {
    if (query.q === 'daily') {
      const present = results[presentAt.get(query.part.tableId)!].results;
      const from = present[0]?.day ?? 0;
      const days = present.length ? present[present.length - 1].day - from + 1 : 0;
      const answer: DailyAnswer = { from, days, groups: [], present: new Array(days).fill(0) };
      for (const r of present) answer.present[r.day - from] = r.v;
      const groups = new Map<string, number[]>();
      for (const r of results[at].results) {
        const k = String(r.k);
        let g = groups.get(k);
        if (!g) groups.set(k, (g = new Array(days).fill(0)));
        g[r.day - from] = r.v;
      }
      answer.groups = [...groups].map(([key, v]) => ({ key, v })).sort((a, b) => (a.key < b.key ? -1 : 1));
      return answer;
    }
    if (query.q === 'totals') {
      const list = (r: Record<string, number>, p: string) => query.ranges.map((_, i) => r[`${p}${i}`] ?? 0);
      const all = results[at].results[0] ?? {};
      const groups = query.part.split ? results[at + 1].results : [];
      const answer: TotalsAnswer = {
        all: list(all, 'v'),
        rows: list(all, 'r'),
        groups: groups.map((r) => ({ key: String(r.g), v: list(r, 'v') })),
        folded: Math.max(0, (groups[0]?.n ?? 0) - groups.length)
      };
      return answer;
    }
    const answer: HoursAnswer = { cells: results[at].results.map((r) => [r.day, r.hour, r.v]) };
    return answer;
  });
}

const PAGE = 50;
export async function listRows(table: TableDef, q: RowsQuery): Promise<RowsAnswer> {
  const { c, n } = slots(table);
  checkPart({ tableId: table.id, agg: 'count', column: null, filters: q.filters, split: null }, new Map([[table.id, table]]));
  const w = where(q.filters, (s) => s);
  let cond = `table_id = ? AND removed_by IS NULL${w.text}`;
  const params: (string | number)[] = [table.id, ...w.params];
  if (q.range) {
    cond += ' AND day BETWEEN ? AND ?';
    params.push(q.range.from, q.range.to);
  }
  const search = q.search.trim().slice(0, 100);
  if (search && c.length) {
    cond += ` AND (${c.map((x) => `${x} LIKE ? ESCAPE '\\'`).join(' OR ')})`;
    const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
    params.push(...c.map(() => like));
  }
  const page = Math.max(0, Math.trunc(q.page));
  const [rows, total] = await env.DB.batch<Record<string, never>>([
    sql(`SELECT id, day, hour, at${[...c, ...n].map((x) => `, ${x}`).join('')} FROM data_row WHERE ${cond} ORDER BY day DESC, id DESC LIMIT ${PAGE} OFFSET ${page * PAGE}`, ...params),
    sql(`SELECT COUNT(*) AS n FROM data_row WHERE ${cond}`, ...params)
  ]);
  return {
    rows: rows.results.map((r) => ({ id: r.id, day: r.day, hour: r.hour, at: r.at, c: c.map((x) => r[x]), n: n.map((x) => r[x]) })),
    total: total.results[0].n,
    pageSize: PAGE
  };
}
