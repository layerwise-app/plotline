import { and, eq, sql } from 'drizzle-orm';
import { db } from '~/db';
import * as t from '~/db/schema';
import { roleRank, type Dashboard, type Metric, type Note, type Role, type TableDef, type WorkspaceMeta } from '~/core/types';
import { UserError } from './errors';
import { unfinishedOf } from './imports';
import { newId } from './secrets';

export type Person = { id: string; name: string; email: string };
export type Ctx = { user: Person; ws: string; role: Role; origin: string };

export async function roleOf(userId: string, ws: string): Promise<Role | null> {
  const [m] = await db
    .select({ role: t.member.role })
    .from(t.member)
    .where(and(eq(t.member.workspaceId, ws), eq(t.member.userId, userId)));
  return m?.role ?? null;
}

/** Someone outside a workspace learns nothing about it, not even that it exists. */
export async function requireRole(user: Person, ws: string, role: Role): Promise<Role> {
  const have = await roleOf(user.id, ws);
  if (!have) throw new UserError('This workspace does not exist, or you are not a member of it.', 404);
  if (roleRank[have] < roleRank[role])
    throw new UserError(role === 'owner' ? 'Only an owner can do this.' : 'Viewers can look, filter, and export. Ask an owner for the editor role.', 403);
  return have;
}

export async function createWorkspace(user: Person, name: string) {
  const id = newId();
  await db.batch([
    db.insert(t.workspace).values({ id, name, timeZone: 'UTC', weekStart: 1 }),
    db.insert(t.member).values({ workspaceId: id, userId: user.id, role: 'owner' })
  ]);
  return id;
}

export async function workspacesOf(user: Person) {
  const list = () =>
    db
      .select({ id: t.workspace.id, name: t.workspace.name, role: t.member.role })
      .from(t.member)
      .innerJoin(t.workspace, eq(t.workspace.id, t.member.workspaceId))
      .where(eq(t.member.userId, user.id))
      .orderBy(t.member.createdAt);
  const found = await list();
  if (found.length) return found;
  // The sign-up hook makes the first workspace; this covers everyone else.
  await createWorkspace(user, workspaceNameFor(user));
  return list();
}
export const workspaceNameFor = (user: { name: string }) => {
  const first = user.name.trim().split(/\s+/)[0]?.slice(0, 40);
  return first ? `${first}’s workspace` : 'My workspace';
};

/** Tables of unfinished uploads are left out unless asked for. */
export async function tablesOf(ws: string, drafts = false): Promise<TableDef[]> {
  const rows = await db
    .select({
      id: t.dataTable.id,
      name: t.dataTable.name,
      dateName: t.dataTable.dateName,
      columns: t.dataTable.columns,
      keyColumn: t.dataTable.keyColumn,
      partialDay: t.dataTable.partialDay,
      hasHours: t.dataTable.hasHours,
      rows: sql<number>`coalesce(sum(${t.daily.rows}), 0)`,
      firstDay: sql<number | null>`min(${t.daily.day})`,
      lastDay: sql<number | null>`max(${t.daily.day})`
    })
    .from(t.dataTable)
    .leftJoin(t.daily, and(eq(t.daily.tableId, t.dataTable.id), eq(t.daily.slot, '')))
    .where(and(eq(t.dataTable.workspaceId, ws), drafts ? undefined : eq(t.dataTable.draft, false)))
    .groupBy(t.dataTable.id)
    .orderBy(t.dataTable.createdAt);
  return rows;
}
export async function tableIn(ws: string, id: string): Promise<TableDef> {
  const found = (await tablesOf(ws)).find((x) => x.id === id);
  if (!found) throw new UserError('This table does not exist in this workspace.', 404);
  return found;
}

export const metricsOf = (ws: string): Promise<Metric[]> =>
  db
    .select({
      id: t.metric.id, name: t.metric.name, meaning: t.metric.meaning, unit: t.metric.unit,
      upIsGood: t.metric.upIsGood, followed: t.metric.followed, position: t.metric.position, def: t.metric.def
    })
    .from(t.metric)
    .where(eq(t.metric.workspaceId, ws))
    .orderBy(t.metric.position);

export async function dashboardsOf(ws: string): Promise<Dashboard[]> {
  const [boards, charts] = await db.batch([
    db.select().from(t.dashboard).where(eq(t.dashboard.workspaceId, ws)).orderBy(t.dashboard.position),
    db.select().from(t.chart).where(eq(t.chart.workspaceId, ws)).orderBy(t.chart.position)
  ]);
  return boards.map((b) => ({
    id: b.id, name: b.name, about: b.about, position: b.position,
    charts: charts.filter((c) => c.dashboardId === b.id).map((c) => ({ ...c.config, id: c.id }))
  }));
}

export const notesOf = (ws: string): Promise<Note[]> =>
  db
    .select({ id: t.note.id, from: t.note.fromDay, to: t.note.toDay, text: t.note.text, author: t.note.author })
    .from(t.note)
    .where(eq(t.note.workspaceId, ws))
    .orderBy(t.note.fromDay);

export async function metaOf(ws: string, role: Role): Promise<WorkspaceMeta> {
  const [[w], tables, metrics, dashboards, notes, unfinished] = await Promise.all([
    db.select().from(t.workspace).where(eq(t.workspace.id, ws)),
    tablesOf(ws), metricsOf(ws), dashboardsOf(ws), notesOf(ws),
    roleRank[role] >= roleRank.editor ? unfinishedOf(ws) : []
  ]);
  return { id: w.id, name: w.name, timeZone: w.timeZone, weekStart: w.weekStart, role, tables, metrics, dashboards, notes, unfinished };
}
