import { env } from 'cloudflare:workers';
import { and, count, desc, eq, gt, isNull, max, ne, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '~/config';
import { showDay } from '~/core/dates';
import type { Chart, ImportRecord, Metric, Role, TableDef } from '~/core/types';
import { db } from '~/db';
import * as t from '~/db/schema';
import { dashboardsOf, metaOf, metricsOf, requireRole, tableIn, tablesOf, type Ctx, type Person } from './access';
import * as data from './data';
import { UserError } from './errors';
import { dropTables, startImport, touch } from './imports';
import * as input from './input';
import { dashboardMail, invitationMail, sendMail } from './mail';
import { addSamplePart, finishSample, removeSample, startSample } from './sample';
import { hashPassword, newId, randomToken, sha256 } from './secrets';

/**
 * Every workspace action, with the role it needs. `runOp` checks membership
 * and role before anything else runs, so an action can't be added without one.
 */
type Op<S extends z.ZodType, O> = { role: Role; input: S; run: (ctx: Ctx, input: z.output<S>) => Promise<O> };
const op = <S extends z.ZodType, O>(role: Role, schema: S, run: (ctx: Ctx, input: z.output<S>) => Promise<O>): Op<S, O> => ({
  role,
  input: schema,
  run
});
const none = z.object({}).optional();
const byId = z.object({ id: input.id });
const inWs = <T extends { workspaceId: any; id: any }>(table: T, ctx: Ctx, id: string) =>
  and(eq(table.id, id), eq(table.workspaceId, ctx.ws));
const gone = (what: string) => new UserError(`This ${what} no longer exists.`, 404);

async function importIn(ctx: Ctx, id: string) {
  const [imp] = await db.select().from(t.dataImport).where(inWs(t.dataImport, ctx, id));
  if (!imp) throw gone('import');
  return imp;
}
/** A CSV upload. The sample's parts have their own actions. */
async function uploadIn(ctx: Ctx, id: string) {
  const imp = await importIn(ctx, id);
  if (imp.source !== 'csv') throw gone('upload');
  return imp;
}
async function dashboardIn(ctx: Ctx, id: string) {
  const [d] = await db.select().from(t.dashboard).where(inWs(t.dashboard, ctx, id));
  if (!d) throw gone('dashboard');
  return d;
}
const zoneOf = async (ws: string) => (await db.select({ z: t.workspace.timeZone }).from(t.workspace).where(eq(t.workspace.id, ws)))[0].z;
const owners = (ws: string) =>
  sql`(select count(*) from ${t.member} where ${t.member.workspaceId} = ${ws} and ${t.member.role} = 'owner')`;

function checkColumns(columns: TableDef['columns'], key: string | null) {
  const c = columns.filter((x) => x.kind === 'category');
  const n = columns.filter((x) => x.kind !== 'category');
  if (c.length > config.categoriesPerTable || n.length > config.numbersPerTable)
    throw new UserError(`A table holds up to ${config.categoriesPerTable} categories and ${config.numbersPerTable} numbers.`);
  if (c.some((x) => x.id[0] !== 'c') || n.some((x) => x.id[0] !== 'n') || new Set(columns.map((x) => x.id)).size !== columns.length)
    throw new UserError('Two columns share the same place in the table.');
  if (new Set(columns.map((x) => x.name.toLowerCase())).size !== columns.length) throw new UserError('Give each column its own name.');
  if (key && !c.some((x) => x.id === key)) throw new UserError('The key has to be a category column.');
}

export const ops = {
  'workspace.get': op('viewer', none, (ctx) => metaOf(ctx.ws, ctx.role)),

  'workspace.update': op('owner', input.workspaceInput, async (ctx, i) => {
    const [before] = await db.select().from(t.workspace).where(eq(t.workspace.id, ctx.ws));
    await db.update(t.workspace).set(i).where(eq(t.workspace.id, ctx.ws));
    if (before.timeZone === i.timeZone) return;
    // Rows with an exact time move to the day they fall on in the new zone.
    for (const table of await tablesOf(ctx.ws)) {
      const span = await env.DB.prepare('SELECT MIN(at) AS a, MAX(at) AS b FROM data_row WHERE table_id = ? AND at IS NOT NULL')
        .bind(table.id)
        .first<{ a: number | null; b: number | null }>();
      if (span?.a == null || span.b == null) continue;
      await env.DB.batch([
        ...data.moveTimes(table.id, { a: span.a, b: span.b }, i.timeZone),
        ...data.resummarize(table)
      ]);
    }
  }),

  'workspace.delete': op('owner', z.object({ name: z.string() }), async (ctx, i) => {
    const [w] = await db.select().from(t.workspace).where(eq(t.workspace.id, ctx.ws));
    if (i.name.trim() !== w.name) throw new UserError('Type the workspace name exactly to delete it.');
    const tables = await db.select({ id: t.dataTable.id }).from(t.dataTable).where(eq(t.dataTable.workspaceId, ctx.ws));
    const pictures = await db.select({ id: t.picture.id }).from(t.picture).where(eq(t.picture.workspaceId, ctx.ws));
    const own = (name: string) => env.DB.prepare(`DELETE FROM ${name} WHERE workspace_id = ?`).bind(ctx.ws);
    await env.DB.batch([
      ...data.dropTableRows(JSON.stringify(tables.map((x) => x.id))),
      ...['share', 'chart', 'dashboard', 'metric', 'note', 'api_key', 'data_import', 'data_table', 'sample_load', 'invitation', 'email_log', 'picture', 'member'].map(own),
      env.DB.prepare('DELETE FROM workspace WHERE id = ?').bind(ctx.ws)
    ]);
    if (pictures.length)
      await env.STORAGE.delete(pictures.map((p) => `pictures/${p.id}.png`)).catch((e) => console.warn('[storage]', e));
  }),

  'workspace.leave': op('viewer', none, async (ctx) => {
    const left = await db
      .delete(t.member)
      .where(and(eq(t.member.workspaceId, ctx.ws), eq(t.member.userId, ctx.user.id), sql`(${t.member.role} <> 'owner' or ${owners(ctx.ws)} > 1)`))
      .returning({ id: t.member.userId });
    if (!left.length) throw new UserError('You are the only owner. Make someone else an owner first, or delete the workspace.');
  }),

  'members.list': op('viewer', none, async (ctx) => {
    const members = await db
      .select({ id: t.user.id, name: t.user.name, email: t.user.email, role: t.member.role })
      .from(t.member)
      .innerJoin(t.user, eq(t.user.id, t.member.userId))
      .where(eq(t.member.workspaceId, ctx.ws))
      .orderBy(t.member.createdAt);
    const invitations =
      ctx.role === 'owner'
        ? await db
            .select({ id: t.invitation.id, email: t.invitation.email, role: t.invitation.role, expiresAt: t.invitation.expiresAt })
            .from(t.invitation)
            .where(and(eq(t.invitation.workspaceId, ctx.ws), isNull(t.invitation.acceptedAt)))
            .orderBy(desc(t.invitation.createdAt))
        : [];
    return { you: ctx.user.id, members, invitations };
  }),

  'member.role': op('owner', z.object({ id: z.string(), role: input.role }), async (ctx, i) => {
    const changed = await db
      .update(t.member)
      .set({ role: i.role })
      .where(
        and(
          eq(t.member.workspaceId, ctx.ws),
          eq(t.member.userId, i.id),
          i.role === 'owner' ? undefined : sql`(${t.member.role} <> 'owner' or ${owners(ctx.ws)} > 1)`
        )
      )
      .returning({ id: t.member.userId });
    if (!changed.length) throw new UserError('A workspace needs at least 1 owner.');
  }),

  'member.remove': op('owner', z.object({ id: z.string() }), async (ctx, i) => {
    const left = await db
      .delete(t.member)
      .where(and(eq(t.member.workspaceId, ctx.ws), eq(t.member.userId, i.id), sql`(${t.member.role} <> 'owner' or ${owners(ctx.ws)} > 1)`))
      .returning({ id: t.member.userId });
    if (!left.length) throw new UserError('A workspace needs at least 1 owner.');
  }),

  'invite.send': op('owner', z.object({ email: input.email, role: input.role }), async (ctx, i) => {
    const [already] = await db
      .select({ id: t.user.id })
      .from(t.member)
      .innerJoin(t.user, eq(t.user.id, t.member.userId))
      .where(and(eq(t.member.workspaceId, ctx.ws), eq(sql`lower(${t.user.email})`, i.email)));
    if (already) throw new UserError('This person is already a member.');
    const [w] = await db.select().from(t.workspace).where(eq(t.workspace.id, ctx.ws));
    const token = randomToken();
    const id = newId();
    const expiresAt = Date.now() + config.invitationDays * 86_400_000;
    // A new invitation to the same address replaces the old one.
    await db.batch([
      db.delete(t.invitation).where(and(eq(t.invitation.workspaceId, ctx.ws), eq(t.invitation.email, i.email), isNull(t.invitation.acceptedAt))),
      db.insert(t.invitation).values({ id, workspaceId: ctx.ws, email: i.email, role: i.role, tokenHash: await sha256(token), invitedBy: ctx.user.id, expiresAt })
    ]);
    try {
      const mail = await sendMail(ctx.ws, 'invitation', invitationMail({
        to: i.email, from: ctx.user.name, workspace: w.name, role: i.role,
        url: `${ctx.origin}/invite/${token}`, until: showDay(Math.floor(expiresAt / 86_400_000), 'long')
      }));
      if (mail.sent) return { sent: true, problem: null as string | null };
      await db.delete(t.invitation).where(eq(t.invitation.id, id));
      return { sent: false, problem: mail.problem as string | null };
    } catch (e) {
      await db.delete(t.invitation).where(eq(t.invitation.id, id));
      throw e;
    }
  }),

  'invite.revoke': op('owner', byId, async (ctx, i) => {
    await db.delete(t.invitation).where(inWs(t.invitation, ctx, i.id));
  }),

  'table.save': op('editor', input.tableInput, async (ctx, i) => {
    checkColumns(i.columns, i.keyColumn);
    const { id, ...fields } = i;
    if (!id) {
      const [{ n }] = await db.select({ n: count() }).from(t.dataTable).where(eq(t.dataTable.workspaceId, ctx.ws));
      if (n >= config.tablesPerWorkspace) throw new UserError(`A workspace holds up to ${config.tablesPerWorkspace} tables.`);
      const made = newId();
      await db.insert(t.dataTable).values({ id: made, workspaceId: ctx.ws, ...fields });
      return { id: made };
    }
    const old = await tableIn(ctx.ws, id);
    for (const c of old.columns) {
      const now = i.columns.find((x) => x.id === c.id);
      if (old.rows && (!now || now.kind !== c.kind || now.scale !== c.scale))
        throw new UserError(`“${c.name}” already holds data. Its type can’t change.`);
    }
    await db.update(t.dataTable).set(fields).where(inWs(t.dataTable, ctx, id));
    if (i.columns.length > old.columns.length && old.rows) await env.DB.batch(data.resummarize({ ...old, columns: i.columns }));
    return { id };
  }),

  'table.delete': op('editor', byId, async (ctx, i) => {
    const table = await tableIn(ctx.ws, i.id);
    // Metrics that read this table go with it, and so do charts left empty.
    await env.DB.batch(await dropTables(ctx.ws, [table.id]));
  }),

  'import.start': op('editor', input.importInput, async (ctx, i) => {
    if (i.table) checkColumns(i.table.columns, i.table.keyColumn);
    return startImport(ctx, i, zoneOf(ctx.ws));
  }),
  /** Where an upload stopped, and how its file was read. */
  'import.resume': op('editor', byId, async (ctx, i) => {
    const imp = await uploadIn(ctx, i.id);
    const have = await db.select({ part: t.importPart.part }).from(t.importPart).where(eq(t.importPart.importId, imp.id));
    if (imp.status === 'open') await touch(imp.id).run();
    return { state: imp.status, tableId: imp.tableId, parts: imp.parts, have: have.map((x) => x.part), fingerprint: imp.fingerprint, plan: imp.plan, total: imp.total };
  }),
  'import.rows': op('editor', z.object({ id: input.id, part: z.number().int().min(0).max(10_000), rows: z.array(input.rowIn).max(config.rowsPerPart) }), async (ctx, i) => {
    const [imp, tables] = await Promise.all([uploadIn(ctx, i.id), tablesOf(ctx.ws, true)]);
    const table = tables.find((x) => x.id === imp.tableId);
    if (!table) throw gone('table');
    if (i.part >= imp.parts) throw new UserError('This upload has no such part.');
    if (imp.status === 'open' && (await data.stagePart(table, imp.id, i.part, i.rows)) !== 'closed') return { state: 'open' as const };
    // Another window finished it first. Its rows are in, once.
    if ((await uploadIn(ctx, i.id)).status === 'done') return { state: 'done' as const };
    throw new UserError('This upload was undone.', 409);
  }),
  'import.commit': op('editor', byId, async (ctx, i) => {
    const [imp, tables, zone] = await Promise.all([uploadIn(ctx, i.id), tablesOf(ctx.ws, true), zoneOf(ctx.ws)]);
    if (imp.status === 'done') return;
    const table = tables.find((x) => x.id === imp.tableId);
    if (!table) throw gone('table');
    if (imp.status === 'undone') throw new UserError('This upload was undone.', 409);
    if (await data.commitImport(ctx.ws, table, imp, zone)) return;
    if ((await uploadIn(ctx, i.id)).status !== 'done') throw new UserError('Something changed while the upload was finishing. Try again.', 409);
  }),
  'import.cancel': op('editor', byId, async (ctx, i) => {
    const imp = await uploadIn(ctx, i.id);
    if (imp.status !== 'open') return;
    const open = `(SELECT id FROM data_import WHERE id = ? AND status = 'open')`;
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM data_row WHERE import_id IN ${open}`).bind(imp.id),
      env.DB.prepare(`DELETE FROM data_table WHERE draft = 1 AND id = (SELECT table_id FROM data_import WHERE id = ? AND status = 'open')`).bind(imp.id),
      env.DB.prepare(`DELETE FROM data_import WHERE id = ? AND status = 'open'`).bind(imp.id)
    ]);
  }),

  'sample.start': op('editor', none, (ctx) => startSample(ctx)),
  'sample.part': op('editor', z.object({ part: z.number().int().min(0).max(1000) }), (ctx, i) => addSamplePart(ctx, i.part)),
  'sample.finish': op('editor', none, (ctx) => finishSample(ctx)),
  'sample.remove': op('editor', none, (ctx) => removeSample(ctx)),

  'import.undo': op('editor', byId, async (ctx, i) => {
    const imp = await importIn(ctx, i.id);
    if (imp.status !== 'done') throw new UserError('This import is already undone.');
    if (Date.now() - imp.createdAt > config.undoHours * 3_600_000)
      throw new UserError(`Imports can be undone for ${config.undoHours} hours. This one is older.`);
    await data.undoImport(await tableIn(ctx.ws, imp.tableId), imp.id);
  }),
  'imports.list': op('viewer', none, async (ctx): Promise<ImportRecord[]> => {
    const list = await db
      .select({
        id: t.dataImport.id, tableId: t.dataImport.tableId, tableName: t.dataTable.name, mode: t.dataImport.mode,
        source: t.dataImport.source, fileName: t.dataImport.fileName, status: t.dataImport.status, added: t.dataImport.added,
        removed: t.dataImport.removed, skipped: t.dataImport.skipped, by: t.dataImport.createdBy, at: t.dataImport.createdAt
      })
      .from(t.dataImport)
      .innerJoin(t.dataTable, eq(t.dataTable.id, t.dataImport.tableId))
      .where(and(eq(t.dataImport.workspaceId, ctx.ws), ne(t.dataImport.status, 'open')))
      .orderBy(desc(t.dataImport.createdAt))
      .limit(100);
    return list;
  }),

  'rows.list': op('viewer', input.rowsQuery, async (ctx, i) => data.listRows(await tableIn(ctx.ws, i.tableId), i)),
  'rows.delete': op('editor', z.object({ tableId: input.id, ids: z.array(z.number().int()).min(1).max(500) }), async (ctx, i) => {
    const table = await tableIn(ctx.ws, i.tableId);
    const id = newId();
    await db.insert(t.dataImport).values({
      id, workspaceId: ctx.ws, tableId: table.id, mode: 'delete', source: 'app', status: 'open', mapped: [], createdBy: ctx.user.name
    });
    await data.removeRows(table, id, i.ids);
    return { id };
  }),
  query: op('viewer', z.object({ queries: input.queries }), async (ctx, i) => data.runQueries(await tablesOf(ctx.ws), i.queries)),

  'metric.save': op('editor', input.metricInput, async (ctx, i) => {
    const [tables, metrics] = await Promise.all([tablesOf(ctx.ws), metricsOf(ctx.ws)]);
    checkMetric(i, tables, metrics);
    const { id, position, ...fields } = i;
    if (id) {
      if (!metrics.some((m) => m.id === id)) throw gone('metric');
      await db.update(t.metric).set({ ...fields, ...(position === undefined ? {} : { position }) }).where(inWs(t.metric, ctx, id));
      return { id };
    }
    if (metrics.length >= 100) throw new UserError('A workspace holds up to 100 metrics.');
    const made = newId();
    await db.insert(t.metric).values({ ...fields, id: made, workspaceId: ctx.ws, position: position ?? Math.max(0, ...metrics.map((m) => m.position)) + 1 });
    return { id: made };
  }),
  'metric.delete': op('editor', byId, async (ctx, i) => {
    const metrics = await metricsOf(ctx.ws);
    const ratio = metrics.find((m) => m.def.kind === 'ratio' && (m.def.top === i.id || m.def.bottom === i.id));
    if (ratio) throw new UserError(`“${ratio.name}” is computed from this metric. Delete that one first.`);
    const used = (await dashboardsOf(ctx.ws)).find((d) => d.charts.some((c) => c.metricIds.includes(i.id)));
    if (used) throw new UserError(`A chart on “${used.name}” shows this metric. Remove the chart first.`);
    await db.delete(t.metric).where(inWs(t.metric, ctx, i.id));
  }),

  'dashboard.save': op('editor', input.dashboardInput, async (ctx, i) => {
    const metrics = new Set((await metricsOf(ctx.ws)).map((m) => m.id));
    if (i.charts.some((c) => c.metricIds.some((m) => !metrics.has(m)))) throw new UserError('A chart uses a metric that no longer exists.');
    let id = i.id;
    const old = new Set<string>();
    if (id) {
      await dashboardIn(ctx, id);
      for (const c of await db.select({ id: t.chart.id }).from(t.chart).where(eq(t.chart.dashboardId, id))) old.add(c.id);
    } else {
      const [{ n, last }] = await db.select({ n: count(), last: max(t.dashboard.position) }).from(t.dashboard).where(eq(t.dashboard.workspaceId, ctx.ws));
      if (n >= 50) throw new UserError('A workspace holds up to 50 dashboards.');
      id = newId();
      await db.insert(t.dashboard).values({ id, workspaceId: ctx.ws, name: i.name, about: i.about, position: (last ?? 0) + 1 });
    }
    // Charts keep their IDs when they belong to this dashboard already.
    const charts = i.charts.map(({ id: cid, ...config }, position) => ({
      id: old.has(cid) ? cid : newId(), workspaceId: ctx.ws, dashboardId: id!, position, config: config as Omit<Chart, 'id'>
    }));
    await db.batch([
      db.update(t.dashboard).set({ name: i.name, about: i.about }).where(eq(t.dashboard.id, id)),
      db.delete(t.chart).where(eq(t.chart.dashboardId, id)),
      ...charts.map((c) => db.insert(t.chart).values(c))
    ]);
    return { id, charts: charts.map((c) => c.id) };
  }),
  'dashboard.delete': op('editor', byId, async (ctx, i) => {
    await db.delete(t.dashboard).where(inWs(t.dashboard, ctx, i.id));
  }),

  'note.save': op('editor', input.noteInput, async (ctx, i) => {
    const fields = { fromDay: i.from, toDay: i.to, text: i.text };
    if (i.id) {
      const done = await db.update(t.note).set(fields).where(inWs(t.note, ctx, i.id)).returning({ id: t.note.id });
      if (!done.length) throw gone('note');
      return { id: i.id };
    }
    const id = newId();
    await db.insert(t.note).values({ ...fields, id, workspaceId: ctx.ws, author: ctx.user.name });
    return { id };
  }),
  'note.delete': op('editor', byId, async (ctx, i) => {
    await db.delete(t.note).where(inWs(t.note, ctx, i.id));
  }),

  'keys.list': op('editor', none, (ctx) =>
    db
      .select({ id: t.apiKey.id, name: t.apiKey.name, hint: t.apiKey.hint, by: t.apiKey.createdBy, createdAt: t.apiKey.createdAt, lastUsedAt: t.apiKey.lastUsedAt })
      .from(t.apiKey)
      .where(eq(t.apiKey.workspaceId, ctx.ws))
      .orderBy(desc(t.apiKey.createdAt))
  ),
  'key.create': op('editor', z.object({ name: z.string().trim().min(1, 'Name the key first.').max(60) }), async (ctx, i) => {
    const [{ n }] = await db.select({ n: count() }).from(t.apiKey).where(eq(t.apiKey.workspaceId, ctx.ws));
    if (n >= 20) throw new UserError('A workspace holds up to 20 keys. Revoke one first.');
    const key = `plot_${randomToken(24)}`;
    await db.insert(t.apiKey).values({
      id: newId(), workspaceId: ctx.ws, name: i.name, hash: await sha256(key), hint: key.slice(-4), createdBy: ctx.user.name
    });
    return { key };
  }),
  'key.revoke': op('editor', byId, async (ctx, i) => {
    await db.delete(t.apiKey).where(inWs(t.apiKey, ctx, i.id));
  }),

  'shares.list': op('editor', z.object({ dashboardId: input.id }), async (ctx, i) => {
    const list = await db
      .select()
      .from(t.share)
      .where(and(eq(t.share.workspaceId, ctx.ws), eq(t.share.dashboardId, i.dashboardId), isNull(t.share.revokedAt)))
      .orderBy(desc(t.share.createdAt));
    return list.map((s) => ({
      id: s.id, url: `${ctx.origin}/share/${s.token}`, hasPassword: s.passwordHash !== null, expiresAt: s.expiresAt,
      allowed: s.allowed, fixed: s.fixed, by: s.createdBy, createdAt: s.createdAt
    }));
  }),
  'share.save': op('editor', input.shareInput, async (ctx, i) => {
    await dashboardIn(ctx, i.dashboardId);
    if (i.expiresAt !== null && i.expiresAt <= Date.now()) throw new UserError('Choose an end date in the future.');
    const fields = {
      expiresAt: i.expiresAt, allowed: i.allowed, fixed: i.fixed,
      ...(i.password === undefined ? {} : { passwordHash: i.password === null ? null : await hashPassword(i.password), secret: randomToken() })
    };
    if (i.id) {
      const done = await db.update(t.share).set(fields).where(and(inWs(t.share, ctx, i.id), isNull(t.share.revokedAt))).returning({ id: t.share.id });
      if (!done.length) throw gone('link');
      return { id: i.id };
    }
    const id = newId();
    await db.insert(t.share).values({ secret: randomToken(), ...fields, id, workspaceId: ctx.ws, dashboardId: i.dashboardId, token: randomToken(), createdBy: ctx.user.name });
    return { id };
  }),
  'share.revoke': op('editor', byId, async (ctx, i) => {
    await db.update(t.share).set({ revokedAt: Date.now() }).where(inWs(t.share, ctx, i.id));
  }),

  'dashboard.email': op(
    'editor',
    z.object({
      dashboardId: input.id,
      shareId: input.id.nullable(),
      to: z.array(input.email).min(1, 'Add at least 1 address.').max(config.addressesPerEmail, `Send to at most ${config.addressesPerEmail} addresses.`),
      dates: z.string().max(60),
      /** The query string that restores the range and filters. */
      search: z.string().max(1000).regex(/^(\?.*)?$/),
      png: z.string().max(1_400_000)
    }),
    async (ctx, i) => {
      const board = await dashboardIn(ctx, i.dashboardId);
      const [w] = await db.select().from(t.workspace).where(eq(t.workspace.id, ctx.ws));
      let url = `${ctx.origin}/dashboard/${ctx.ws}/boards/${board.id}${i.search}`;
      let open = `Only members of ${w.name} can open the link.`;
      if (i.shareId) {
        const [s] = await db
          .select()
          .from(t.share)
          .where(and(inWs(t.share, ctx, i.shareId), eq(t.share.dashboardId, board.id), isNull(t.share.revokedAt), or(isNull(t.share.expiresAt), gt(t.share.expiresAt, Date.now()))));
        if (!s) throw gone('link');
        url = `${ctx.origin}/share/${s.token}${i.search}`;
        open = s.passwordHash ? 'The link asks for a password. Get it from the sender.' : 'Anyone with the link can view this dashboard.';
      }
      const bytes = Uint8Array.from(atob(i.png), (c) => c.charCodeAt(0));
      if ([0x89, 0x50, 0x4e, 0x47].some((b, k) => bytes[k] !== b)) throw new UserError('The picture has to be a PNG.');
      const picture = randomToken();
      await env.STORAGE.put(`pictures/${picture}.png`, bytes, { contentType: 'image/png', visibility: 'private' });
      await db.insert(t.picture).values({ id: picture, workspaceId: ctx.ws });
      const results: { to: string; sent: boolean; problem: string | null }[] = [];
      for (const to of new Set(i.to)) {
        try {
          const r = await sendMail(ctx.ws, 'dashboard', dashboardMail({
            to, from: ctx.user.name, workspace: w.name, dashboard: board.name, dates: i.dates,
            picture: `${ctx.origin}/api/picture/${picture}`, url, open
          }));
          results.push({ to, ...r });
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          results.push({ to, sent: false, problem: e.message });
        }
      }
      return results;
    }
  )
} satisfies Record<string, Op<any, any>>;

export type Ops = typeof ops;
export type OpName = keyof Ops;
export type OpInput<K extends OpName> = z.input<Ops[K]['input']>;
export type OpOutput<K extends OpName> = Awaited<ReturnType<Ops[K]['run']>>;

function checkMetric(i: z.output<typeof input.metricInput>, tables: TableDef[], metrics: Metric[]) {
  if (i.def.kind === 'ratio') {
    const parts = [i.def.top, i.def.bottom].map((id) => metrics.find((m) => m.id === id));
    if (parts.some((m) => !m || m.def.kind !== 'base' || m.def.agg === 'average' || m.id === i.id))
      throw new UserError('A ratio divides 2 metrics that are sums, counts, or distinct counts.');
    return;
  }
  const d = i.def;
  const table = tables.find((x) => x.id === d.tableId);
  if (!table) throw new UserError('Choose a table for this metric.');
  const col = table.columns.find((c) => c.id === d.column);
  if (d.agg !== 'count' && (!col || (col.kind === 'category') !== (d.agg === 'distinct')))
    throw new UserError(d.agg === 'distinct' ? 'Choose a category to count.' : 'Choose a number to add up.');
  if (d.filters.some((f) => !table.columns.some((c) => c.id === f.column && c.kind === 'category')))
    throw new UserError('A filter uses a column this table doesn’t have.');
}

/** The only way in: membership and role first, then the input, then the work. */
export async function runOp(user: Person, origin: string, ws: string, name: string, raw: unknown): Promise<unknown> {
  if (!Object.hasOwn(ops, name)) throw new UserError('Unknown action.', 404);
  const found = ops[name as OpName] as unknown as Op<z.ZodType, unknown>;
  const role = await requireRole(user, ws, found.role);
  const parsed = found.input.safeParse(raw);
  if (!parsed.success) throw new UserError(parsed.error.issues[0]?.message ?? 'Something in this form is not valid.');
  return found.run({ user, ws, role, origin }, parsed.data);
}
