import { env } from 'cloudflare:workers';
import type { z } from 'zod';
import { config } from '~/config';
import { basesOf } from '~/core/metrics';
import type { TableDef, Unfinished } from '~/core/types';
import { sampleMetrics } from '~/sample/workspace';
import { dashboardsOf, metricsOf, tablesOf, type Ctx } from './access';
import * as data from './data';
import { UserError } from './errors';
import type { importInput } from './input';
import { newId } from './secrets';

/**
 * Uploads that can stop at any moment. `start` says which parts are missing,
 * each part counts once, and `commit` makes every row live in 1 transaction.
 * Running any of them again is safe, from the same window or another one.
 */
const { sql } = data;

export type Started = {
  /** `done` means these exact rows were already added, at `at`. */
  state: 'open' | 'done';
  id: string;
  tableId: string;
  parts: number;
  have: number[];
  at: number;
};
type Found = { id: string; table_id: string; status: 'open' | 'done'; parts: number; created_at: number; have: string };
const findImport = (ws: string, fingerprint: string, done: boolean) =>
  sql(
    `SELECT i.id, i.table_id, i.status, i.parts, i.created_at, (SELECT json_group_array(part) FROM import_part WHERE import_id = i.id) AS have
     FROM data_import i WHERE i.workspace_id = ? AND i.fingerprint = ? AND i.status IN ('open'${done ? ", 'done'" : ''})
     ORDER BY i.status = 'open' DESC, i.created_at DESC LIMIT 1`,
    ws, fingerprint
  );
const started = (f: Found): Started => ({ state: f.status, id: f.id, tableId: f.table_id, parts: f.parts, have: JSON.parse(f.have) as number[], at: f.created_at });

/** Keeps an upload someone came back to from being cleared as abandoned. */
export const touch = (id: string) => sql(`UPDATE data_import SET created_at = ? WHERE id = ? AND status = 'open'`, Date.now(), id);

export async function startImport(ctx: Ctx, i: z.output<typeof importInput>, zoneNow: Promise<string>): Promise<Started> {
  // Replacing or updating twice changes nothing, but adding twice would.
  const done = i.mode === 'add' && !i.again;
  const [zone, tables, found, held] = await Promise.all([
    zoneNow,
    tablesOf(ctx.ws, true),
    findImport(ctx.ws, i.fingerprint, done).first<Found>(),
    data.liveRows(ctx.ws, i.mode === 'replace' ? i.tableId : undefined)
  ]);
  if (found) {
    if (found.status === 'open') await touch(found.id).run();
    return started(found);
  }
  const table = i.tableId ? tables.find((t) => t.id === i.tableId) : null;
  if (table === undefined) throw new UserError('This table does not exist in this workspace.', 404);
  if (i.mode === 'update' && !table?.keyColumn) throw new UserError('Choose a key column for this table before updating by key.');
  if (!table && tables.length >= config.tablesPerWorkspace) throw new UserError(`A workspace holds up to ${config.tablesPerWorkspace} tables.`);
  if (i.mode !== 'update' && held + i.total > config.rowsPerWorkspace) throw data.tooMany();

  const [id, tableId, now] = [newId(), table?.id ?? newId(), Date.now()];
  // Checked again inside the transaction, for a window that asked at the same time.
  const fresh = `WHERE NOT EXISTS (SELECT 1 FROM data_import WHERE workspace_id = ? AND fingerprint = ? AND status IN ('open'${done ? ", 'done'" : ''}))`;
  const results = await env.DB.batch<Found>([
    ...data.purge(ctx.ws),
    ...(i.table ? [draftTable({ ...i.table, id: tableId }, ctx.ws, now, fresh, [ctx.ws, i.fingerprint])] : []),
    sql(
      `INSERT INTO data_import (id, workspace_id, table_id, mode, source, file_name, status, skipped, mapped, parts, total, fingerprint, zone, plan, created_by, created_at)
       SELECT ?, ?, ?, ?, 'csv', ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ? ${fresh}`,
      id, ctx.ws, tableId, i.mode, i.fileName, i.skipped, JSON.stringify(i.mapped), i.parts, i.total, i.fingerprint, i.zone ?? zone, i.plan, ctx.user.name, now,
      ctx.ws, i.fingerprint
    ),
    findImport(ctx.ws, i.fingerprint, done)
  ]);
  return started(results[results.length - 1].results[0]);
}

type NewTable = Pick<TableDef, 'id' | 'name' | 'dateName' | 'columns' | 'keyColumn' | 'partialDay'>;
/** A table nobody sees until its first upload is finished. */
export const draftTable = (t: NewTable, ws: string, at: number, where: string, params: string[]) =>
  sql(
    `INSERT INTO data_table (id, workspace_id, name, date_name, columns, key_column, partial_day, has_hours, draft, created_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, 0, 1, ? ${where}`,
    t.id, ws, t.name, t.dateName, JSON.stringify(t.columns), t.keyColumn, t.partialDay, at, ...params
  );

/** Takes tables away, with the metrics that read them and the charts left empty. */
export async function dropTables(ws: string, ids: string[]): Promise<data.Stmt[]> {
  const [tables, metrics, dashboards] = await Promise.all([tablesOf(ws, true), metricsOf(ws), dashboardsOf(ws)]);
  const lost = new Set(metrics.filter((m) => basesOf({ tables, metrics }, m).some((b) => ids.includes(b.tableId))).map((m) => m.id));
  const charts = dashboards.flatMap((d) => d.charts).filter((c) => c.metricIds.some((m) => lost.has(m)));
  const drop = (table: string, list: string[]) => sql(`DELETE FROM ${table} WHERE workspace_id = ? AND id IN (SELECT value FROM json_each(?))`, ws, JSON.stringify(list));
  return [
    ...data.dropTableRows(JSON.stringify(ids)),
    drop('data_table', ids), drop('metric', [...lost]), drop('chart', charts.map((c) => c.id))
  ];
}

/* ---------- What stopped partway ---------- */

type ImportRow = {
  id: string; table_id: string; table_name: string; source: 'csv' | 'sample'; status: 'open' | 'done'; file_name: string; parts: number;
  total: number; fingerprint: string | null; plan: string | null; created_by: string; have: string; other: number;
};
export type Situation = {
  load: { id: string; version: string } | null;
  sample: ImportRow[];
  csv: ImportRow[];
  /** The sample's rows are here, so loading it again would double them. */
  loaded: boolean;
  /** Tables left by an earlier version, which loaded the sample step by step. */
  remains: boolean;
};
export async function situationOf(ws: string): Promise<Situation> {
  const [load, imports, counts] = await env.DB.batch<any>([
    sql('SELECT id, version FROM sample_load WHERE workspace_id = ?', ws),
    sql(
      `SELECT i.id, i.table_id, t.name AS table_name, i.source, i.status, i.file_name, i.parts, i.total, i.fingerprint, i.plan, i.created_by,
         (SELECT json_group_array(part) FROM import_part WHERE import_id = i.id) AS have,
         (SELECT COUNT(*) FROM data_import o WHERE o.table_id = i.table_id AND o.source <> 'sample') AS other
       FROM data_import i JOIN data_table t ON t.id = i.table_id
       WHERE i.workspace_id = ? AND ((i.source = 'csv' AND i.status = 'open') OR (i.source = 'sample' AND i.status IN ('open', 'done')))
       ORDER BY t.created_at`,
      ws
    ),
    sql(
      `SELECT (SELECT COUNT(*) FROM metric WHERE workspace_id = ?1) AS metrics, (SELECT COUNT(*) FROM dashboard WHERE workspace_id = ?1) AS dashboards,
         EXISTS (${sampleRows('?1')}) AS loaded`,
      ws
    )
  ]);
  const list = imports.results as ImportRow[];
  const sample = list.filter((i) => i.source === 'sample');
  const n = counts.results[0] as { metrics: number; dashboards: number; loaded: number };
  const remains = !load.results.length && sample.some((i) => i.parts === 0) && n.dashboards === 0 && n.metrics < sampleMetrics.length;
  return { load: load.results[0] ?? null, sample, csv: list.filter((i) => i.source === 'csv'), loaded: n.loaded === 1, remains };
}
export const sampleRows = (ws: string) =>
  `SELECT 1 FROM data_import i JOIN daily d ON d.table_id = i.table_id AND d.slot = '' WHERE i.workspace_id = ${ws} AND i.source = 'sample' AND i.status = 'done'`;
export const arrived = (i: { have: string }) => (JSON.parse(i.have) as number[]).length;

export async function unfinishedOf(ws: string): Promise<Unfinished[]> {
  const s = await situationOf(ws);
  const add = (l: ImportRow[], f: (i: ImportRow) => number) => l.reduce((a, i) => a + f(i), 0);
  return [
    ...(s.load ? [{ kind: 'sample' as const, have: add(s.sample, arrived), parts: add(s.sample, (i) => i.parts) }] : s.remains ? [{ kind: 'sample' as const, have: 0, parts: 0 }] : []),
    ...s.csv.map((i) => ({
      kind: 'csv' as const, id: i.id, fingerprint: i.fingerprint, fileName: i.file_name, tableName: i.table_name, have: arrived(i), parts: i.parts, by: i.created_by
    }))
  ];
}
