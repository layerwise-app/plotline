import { env } from 'cloudflare:workers';
import { config } from '~/config';
import type { RowIn } from '~/core/types';
import { generateSample, sampleTables, sampleVersion, type SampleKey } from '~/sample/generate';
import { company } from '~/sample/skerry-line';
import { chartFrom, sampleDashboards, sampleMetrics, sampleNotes, samplePartialDay } from '~/sample/workspace';
import { dashboardsOf, metricsOf, tablesOf, type Ctx } from './access';
import * as data from './data';
import { UserError } from './errors';
import { arrived, draftTable, dropTables, sampleRows, situationOf, touch, type Situation } from './imports';
import { newId } from './secrets';

/**
 * Loads the sample in parts. The server makes the rows itself, so a browser
 * only says which part comes next. The tables stay hidden until `finish`,
 * which adds everything in 1 transaction.
 */
const { sql } = data;
type Part = { key: SampleKey; part: number; rows: RowIn[] };
type Plan = { version: string; parts: Part[]; count: Record<SampleKey, { parts: number; rows: number }>; rows: number };
let made: Plan | null = null;
export function samplePlan(): Plan {
  if (made) return made;
  const all = generateSample();
  const size = config.rowsPerPart;
  const plan: Plan = { version: `${sampleVersion(all)}/${size}`, parts: [], count: {} as Plan['count'], rows: 0 };
  for (const key of Object.keys(sampleTables) as SampleKey[]) {
    const rows = all[key];
    const n = Math.ceil(rows.length / size);
    plan.count[key] = { parts: n, rows: rows.length };
    plan.rows += rows.length;
    for (let part = 0; part < n; part++) plan.parts.push({ key, part, rows: rows.slice(part * size, (part + 1) * size) });
  }
  return (made = plan);
}

export type SampleState = { state: 'open' | 'done'; parts: number; have: number[] };
const done: SampleState = { state: 'done', parts: 0, have: [] };
const importOf = (s: Situation, key: string) => s.sample.find((i) => i.plan === key);
function progress(s: Situation): SampleState {
  const { parts } = samplePlan();
  const have = parts.flatMap((p, i) => ((JSON.parse(importOf(s, p.key)?.have ?? '[]') as number[]).includes(p.part) ? [i] : []));
  return { state: 'open', parts: parts.length, have };
}

/** Takes away whatever an unfinished load left behind, and nothing else. */
async function clear(ws: string, s: Situation): Promise<data.Stmt[]> {
  if (s.load) {
    const ids = JSON.stringify(s.sample.filter((i) => i.status === 'open').map((i) => i.table_id));
    return [
      ...data.dropTableRows(ids),
      sql('DELETE FROM data_table WHERE workspace_id = ? AND draft = 1 AND id IN (SELECT value FROM json_each(?))', ws, ids),
      sql('DELETE FROM sample_load WHERE workspace_id = ? AND id = ?', ws, s.load.id)
    ];
  }
  if (!s.remains) return [];
  // A table that also holds someone's own rows stays, and no longer counts as left over.
  const [own, ours] = [s.sample.filter((i) => i.other), s.sample.filter((i) => !i.other)];
  const empty = (await tablesOf(ws)).filter((t) => !t.rows && Object.values(sampleTables).some((x) => x.name === t.name && JSON.stringify(x.columns) === JSON.stringify(t.columns)));
  const bare = await sql(
    'SELECT value AS id FROM json_each(?) WHERE value NOT IN (SELECT table_id FROM data_import WHERE workspace_id = ?)',
    JSON.stringify(empty.map((t) => t.id)), ws
  ).all<{ id: string }>();
  return [
    ...(await dropTables(ws, [...ours.map((i) => i.table_id), ...bare.results.map((r) => r.id)])),
    ...own.map((i) => sql('UPDATE data_import SET parts = 1 WHERE id = ?', i.id))
  ];
}

export async function startSample(ctx: Ctx): Promise<SampleState> {
  const plan = samplePlan();
  const now = await situationOf(ctx.ws);
  if (now.load?.version === plan.version) {
    await env.DB.batch([sql('UPDATE sample_load SET created_at = ? WHERE workspace_id = ?', Date.now(), ctx.ws), ...now.sample.map((i) => touch(i.id))]);
    return progress(now);
  }
  if (!now.load && !now.remains && now.loaded) return done;
  const [before, tables, held] = await Promise.all([clear(ctx.ws, now), tablesOf(ctx.ws, true), data.liveRows(ctx.ws)]);
  const old = new Set(now.load || now.remains ? now.sample.map((i) => i.table_id) : []);
  const kept = tables.filter((t) => !old.has(t.id));
  const keys = Object.keys(sampleTables) as SampleKey[];
  if (kept.length + keys.length > config.tablesPerWorkspace) throw new UserError(`A workspace holds up to ${config.tablesPerWorkspace} tables, and the sample adds ${keys.length}.`);
  if (held - tables.filter((t) => old.has(t.id)).reduce((a, t) => a + t.rows, 0) + plan.rows > config.rowsPerWorkspace) throw data.tooMany();

  const [load, at] = [newId(), Date.now()];
  // Only 1 window gets to add the load. The others find it and help.
  const mine = 'WHERE EXISTS (SELECT 1 FROM sample_load WHERE workspace_id = ? AND id = ?)';
  await env.DB.batch([
    ...before,
    sql(
      `INSERT INTO sample_load (workspace_id, id, version, created_at) SELECT ?, ?, ?, ? WHERE NOT EXISTS (${sampleRows('?')}) ON CONFLICT (workspace_id) DO NOTHING`,
      ctx.ws, load, plan.version, at, ctx.ws
    ),
    ...keys.flatMap((key, i) => {
      const id = newId();
      const { name, dateName, columns } = sampleTables[key];
      return [
        draftTable({ id, name, dateName, columns, keyColumn: null, partialDay: samplePartialDay }, ctx.ws, at + i, mine, [ctx.ws, load]),
        sql(
          `INSERT INTO data_import (id, workspace_id, table_id, mode, source, file_name, status, mapped, parts, total, plan, created_by, created_at)
           SELECT ?, ?, ?, 'add', 'sample', ?, 'open', ?, ?, ?, ?, ?, ? ${mine}`,
          newId(), ctx.ws, id, `${company.name} sample`, JSON.stringify(columns.map((c) => c.id)), plan.count[key].parts, plan.count[key].rows, key, ctx.user.name, at,
          ctx.ws, load
        )
      ];
    })
  ]);
  const after = await situationOf(ctx.ws);
  return after.load ? progress(after) : done;
}

const removed = () => new UserError('The sample was removed in another window.', 409);
const changed = () => new UserError('The sample has a new version. Load it again to start over.', 409);

export async function addSamplePart(ctx: Ctx, part: number): Promise<{ state: 'open' | 'done' }> {
  const plan = samplePlan();
  const p = plan.parts[part];
  if (!p) throw new UserError('The sample has no such part.');
  const now = await situationOf(ctx.ws);
  if (!now.load) {
    if (now.loaded) return { state: 'done' };
    throw removed();
  }
  if (now.load.version !== plan.version) throw changed();
  const imp = importOf(now, p.key);
  if (!imp) throw removed();
  const { columns } = sampleTables[p.key];
  const r = await data.stagePart({ id: imp.table_id, columns, hasHours: false }, imp.id, p.part, p.rows);
  if (r !== 'closed') return { state: 'open' };
  if ((await situationOf(ctx.ws)).loaded) return { state: 'done' };
  throw removed();
}

/** Every row, metric, dashboard, and note appears at once, or none does. */
export async function finishSample(ctx: Ctx): Promise<void> {
  const [now, held, metrics, dashboards] = await Promise.all([situationOf(ctx.ws), data.liveRows(ctx.ws), metricsOf(ctx.ws), dashboardsOf(ctx.ws)]);
  if (!now.load) {
    if (now.loaded) return;
    throw removed();
  }
  if (now.sample.some((i) => arrived(i) < i.parts)) throw new UserError('Some of the sample has not arrived yet. Finish loading it first.', 409);
  if (held + now.sample.reduce((a, i) => a + i.total, 0) > config.rowsPerWorkspace) throw data.tooMany();

  const ids: Record<string, string> = Object.fromEntries(sampleMetrics.map((m) => [m.key, newId()]));
  const tableIds = Object.fromEntries(now.sample.map((i) => [i.plan!, i.table_id])) as Record<SampleKey, string>;
  const metric = (k: string) => ids[k];
  const last = (list: { position: number }[]) => Math.max(0, ...list.map((x) => x.position)) + 1;
  const [m0, d0] = [last(metrics), last(dashboards)];
  const boards = sampleDashboards.filter((d) => !dashboards.some((x) => x.name === d.name)).map((d) => ({ ...d, id: newId() }));
  const at = Date.now();
  try {
    await env.DB.batch([
      data.insist('EXISTS (SELECT 1 FROM sample_load WHERE workspace_id = ? AND id = ?)', ctx.ws, now.load.id),
      ...now.sample.flatMap((i) => {
        const t = sampleTables[i.plan as SampleKey];
        return data.finishStatements(
          { id: i.table_id, name: t.name, dateName: t.dateName, columns: t.columns, keyColumn: null, partialDay: samplePartialDay, rows: 0, firstDay: null, lastDay: null, hasHours: false },
          { id: i.id, mode: 'add', mapped: [] }, i.total
        );
      }),
      insertMany('metric', ['id', 'workspace_id', 'name', 'meaning', 'unit', 'up_is_good', 'followed', 'position', 'def'], sampleMetrics.map((s, i) => {
        const m = s.build((k) => tableIds[k], metric);
        return [ids[s.key], ctx.ws, m.name, m.meaning, m.unit, Number(m.upIsGood), Number(m.followed), m0 + i, JSON.stringify(m.def)];
      })),
      insertMany('dashboard', ['id', 'workspace_id', 'name', 'about', 'position'], boards.map((d, i) => [d.id, ctx.ws, d.name, d.about, d0 + i])),
      insertMany('chart', ['id', 'workspace_id', 'dashboard_id', 'position', 'config'], boards.flatMap((d) => d.charts.map((c, i) => {
        const { id, ...config } = chartFrom(c, newId(), metric);
        return [id, ctx.ws, d.id, i, JSON.stringify(config)];
      }))),
      insertMany('note', ['id', 'workspace_id', 'from_day', 'to_day', 'text', 'author', 'created_at'], sampleNotes.map((n) => [newId(), ctx.ws, n.from, n.to, n.text, ctx.user.name, at])),
      sql('DELETE FROM sample_load WHERE workspace_id = ?', ctx.ws)
    ]);
  } catch (e) {
    if (!data.insisted(e)) throw e;
    if (!(await situationOf(ctx.ws)).loaded) throw removed();
  }
}

export async function removeSample(ctx: Ctx): Promise<void> {
  const list = await clear(ctx.ws, await situationOf(ctx.ws));
  if (list.length) await env.DB.batch(list);
}

const insertMany = (table: string, columns: string[], rows: (string | number)[][]) =>
  sql(`INSERT INTO ${table} (${columns.join(', ')}) SELECT ${columns.map((_, i) => `json_extract(value, '$[${i}]')`).join(', ')} FROM json_each(?)`, JSON.stringify(rows));
