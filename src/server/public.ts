import { env } from 'cloudflare:workers';
import { and, eq, gt, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { config } from '~/config';
import { convertRows, type FieldMap } from '~/core/csv';
import { measure } from '~/core/metrics';
import type { Answer, Dashboard, Filter, Part, Query, WorkspaceMeta } from '~/core/types';
import { db } from '~/db';
import * as t from '~/db/schema';
import { metaOf, tablesOf, type Person } from './access';
import { addBatch, runQueries } from './data';
import { UserError } from './errors';
import * as input from './input';
import { checkPassword, newId, sameText, sha256, sign } from './secrets';

/* ---------- Invitations ---------- */

const invalid = 'This invitation has expired, was used, or was taken back. Ask for a new one.';
async function invitation(token: string) {
  const [i] = await db
    .select({ id: t.invitation.id, ws: t.invitation.workspaceId, email: t.invitation.email, role: t.invitation.role, workspace: t.workspace.name })
    .from(t.invitation)
    .innerJoin(t.workspace, eq(t.workspace.id, t.invitation.workspaceId))
    .where(and(eq(t.invitation.tokenHash, await sha256(token)), isNull(t.invitation.acceptedAt), gt(t.invitation.expiresAt, Date.now())));
  return i ?? null;
}
export async function previewInvitation(token: string) {
  const i = await invitation(token);
  return i ? { email: i.email, role: i.role, workspace: i.workspace } : null;
}
export async function acceptInvitation(user: Person, token: string) {
  const i = await invitation(token);
  if (!i) throw new UserError(invalid, 404);
  if (user.email.toLowerCase() !== i.email)
    throw new UserError(`This invitation is for ${i.email}. Sign in with that address to accept it.`, 403);
  // Claiming it is atomic, so the link works once even when opened twice.
  const claimed = await db
    .update(t.invitation)
    .set({ acceptedAt: Date.now() })
    .where(and(eq(t.invitation.id, i.id), isNull(t.invitation.acceptedAt)))
    .returning({ id: t.invitation.id });
  if (!claimed.length) throw new UserError(invalid, 404);
  await db.insert(t.member).values({ workspaceId: i.ws, userId: user.id, role: i.role }).onConflictDoNothing();
  return { workspaceId: i.ws };
}

/* ---------- Share links ---------- */

async function openShare(token: string) {
  const [s] = await db.select().from(t.share).where(eq(t.share.token, token));
  // Expired, revoked, and unknown links all look the same.
  if (!s || s.revokedAt !== null || (s.expiresAt !== null && s.expiresAt <= Date.now())) return null;
  return s;
}
type Share = NonNullable<Awaited<ReturnType<typeof openShare>>>;

async function passFor(s: Share) {
  return sign(s.secret, `${s.id}:${s.passwordHash}`);
}
const closed = () => new UserError('This link has ended or was turned off. Ask the person who sent it for a new one.', 404);

async function enter(token: string, pass: string | null): Promise<Share> {
  const s = await openShare(token);
  if (!s) throw closed();
  if (s.passwordHash && !(pass && sameText(pass, await passFor(s)))) throw new UserError('This link needs a password.', 401);
  return s;
}

export async function unlockShare(token: string, password: string) {
  const s = await openShare(token);
  if (!s) throw closed();
  if (!s.passwordHash) return { pass: '' };
  const minute = Math.floor(Date.now() / 60_000);
  const r = await env.DB.prepare(
    'UPDATE share SET tries = CASE WHEN minute = ? THEN tries + 1 ELSE 1 END, minute = ? WHERE id = ? RETURNING tries'
  ).bind(minute, minute, s.id).first<{ tries: number }>();
  if ((r?.tries ?? 0) > config.passwordTriesPerMinute) throw new UserError('Too many tries. Wait 1 minute and try again.', 429);
  if (!(await checkPassword(password.slice(0, 100), s.passwordHash))) throw new UserError('That password isn’t right.', 401);
  return { pass: await passFor(s) };
}

type SharedMeta = { meta: WorkspaceMeta; dashboard: Dashboard; allowed: string[]; fixed: Filter[] };

/** Only what the shared dashboard needs. Notes come without their authors. */
async function sharedMeta(s: Share): Promise<SharedMeta> {
  const all = await metaOf(s.workspaceId, 'viewer');
  const dashboard = all.dashboards.find((d) => d.id === s.dashboardId);
  if (!dashboard) throw closed();
  const used = new Set(dashboard.charts.flatMap((c) => c.metricIds));
  for (const m of all.metrics) if (used.has(m.id) && m.def.kind === 'ratio') used.add(m.def.top).add(m.def.bottom);
  const metrics = all.metrics.filter((m) => used.has(m.id));
  const tableIds = new Set(metrics.flatMap((m) => (m.def.kind === 'base' ? [m.def.tableId] : [])));
  return {
    meta: { ...all, id: 'shared', notes: all.notes.map((n) => ({ ...n, author: '' })), metrics, tables: all.tables.filter((x) => tableIds.has(x.id)), dashboards: [dashboard], unfinished: [] },
    dashboard,
    allowed: s.allowed,
    fixed: s.fixed
  };
}

export async function loadShare(token: string, pass: string | null) {
  const s = await openShare(token);
  if (!s) return { state: 'closed' as const };
  if (s.passwordHash && !(pass && sameText(pass, await passFor(s)))) return { state: 'locked' as const };
  const shared = await sharedMeta(s);
  // Columns outside the shared charts and allowed filters stay private.
  const names = shownNames(shared);
  for (const table of shared.meta.tables)
    table.columns = table.columns.filter((c) => c.kind !== 'category' || names.has(c.name.toLowerCase()) || filterSlots(shared, table.id).has(c.id));
  return { state: 'open' as const, ...shared };
}

const shownNames = (x: SharedMeta) =>
  new Set([...x.allowed, ...x.dashboard.charts.flatMap((c) => (c.split ? [c.split] : [])), ...x.fixed.map((f) => f.column)].map((n) => n.toLowerCase()));
const filterSlots = (x: SharedMeta, tableId: string) =>
  new Set(x.meta.metrics.flatMap((m) => (m.def.kind === 'base' && m.def.tableId === tableId ? [...m.def.filters.map((f) => f.column), ...(m.def.agg === 'distinct' ? [m.def.column!] : [])] : [])));

/**
 * A visitor asks by chart, not by table: the server builds each question from
 * the saved chart, adds the filters that always apply, and accepts only the
 * filters and splits the link allows.
 */
export const shareAsk = z.object({
  asks: z
    .array(
      z.object({
        chartId: z.string().max(64),
        metricId: input.id,
        split: z.string().max(80).nullable(),
        filters: z.array(input.filter).max(12),
        q: z.enum(['daily', 'totals', 'hours']),
        ranges: z.array(input.range).max(8)
      })
    )
    .max(40)
});
export async function queryShare(token: string, pass: string | null, raw: unknown): Promise<{ top: Answer; bottom: Answer | null }[]> {
  const s = await enter(token, pass);
  const parsed = shareAsk.safeParse(raw);
  if (!parsed.success) throw new UserError('This question is not valid.');
  const shared = await sharedMeta(s);
  const allowed = new Set(shared.allowed.map((x) => x.toLowerCase()));
  const queries: Query[] = [];
  const plan = parsed.data.asks.map((a) => {
    const chart = shared.dashboard.charts.find((c) => c.id === a.chartId);
    const metric = shared.meta.metrics.find((m) => m.id === a.metricId);
    if (!chart || !metric || !chart.metricIds.includes(metric.id)) throw new UserError('This chart is not part of the shared dashboard.', 403);
    if (a.filters.some((f) => !allowed.has(f.column.toLowerCase()))) throw new UserError('This link doesn’t allow that filter.', 403);
    if (a.split && a.split !== chart.split && !allowed.has(a.split.toLowerCase())) throw new UserError('This link doesn’t allow that split.', 403);
    const m = measure(shared.meta, metric, [...chart.filters, ...shared.fixed, ...a.filters], a.split);
    if (!m) throw new UserError('This chart can’t be computed.');
    const add = (part: Part) => queries.push(a.q === 'totals' ? { q: 'totals', part, ranges: a.ranges } : { q: a.q, part }) - 1;
    return { top: add(m.top), bottom: m.bottom ? add(m.bottom) : null };
  });
  const answers = await runQueries(shared.meta.tables, queries);
  return plan.map((p) => ({ top: answers[p.top], bottom: p.bottom === null ? null : answers[p.bottom] }));
}

/* ---------- Sending rows ---------- */

const reply = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } });

/** POST /api/rows with `Authorization: Bearer plot_…`. */
export async function receiveRows(request: Request): Promise<Response> {
  const key = /^Bearer (plot_[0-9a-f]{48})$/.exec(request.headers.get('authorization') ?? '')?.[1];
  const minute = Math.floor(Date.now() / 60_000);
  const found = key
    ? await env.DB.prepare(
        `UPDATE api_key SET hits = CASE WHEN minute = ? THEN hits + 1 ELSE 1 END, minute = ?, last_used_at = ? WHERE hash = ? RETURNING workspace_id AS ws, name, hits`
      ).bind(minute, minute, Date.now(), await sha256(key)).first<{ ws: string; name: string; hits: number }>()
    : null;
  if (!found) return reply(401, { error: 'This key is missing, wrong, or revoked.' });
  if (found.hits > config.requestsPerMinutePerKey)
    return reply(429, { error: `A key can send ${config.requestsPerMinutePerKey} requests a minute.` }, { 'retry-after': '60' });

  if (Number(request.headers.get('content-length') ?? 0) > 8_000_000) return reply(413, { error: 'Send at most 8 MB at a time.' });
  const body = (await request.json().catch(() => null)) as { table?: unknown; batch?: unknown; rows?: unknown } | null;
  if (!body || typeof body !== 'object') return reply(400, { error: 'The body has to be JSON.' });
  const { table: tableName, batch, rows } = body;
  if (typeof batch !== 'string' || !/^[\w.:-]{1,100}$/.test(batch))
    return reply(400, { error: 'Give each batch an id of up to 100 letters, digits, dots, dashes, or colons in "batch".' });
  if (!Array.isArray(rows) || !rows.length) return reply(400, { error: 'Send at least 1 row in "rows".' });
  if (rows.length > config.rowsPerRequest) return reply(413, { error: `Send at most ${config.rowsPerRequest} rows at a time.` });
  const table = (await tablesOf(found.ws)).find((x) => x.id === tableName || (typeof tableName === 'string' && x.name.toLowerCase() === tableName.toLowerCase()));
  if (!table) return reply(404, { error: 'This workspace has no table with that name.' });
  const zone = (await db.select({ z: t.workspace.timeZone }).from(t.workspace).where(eq(t.workspace.id, found.ws)))[0].z;

  // The same reader as CSV uploads, so both ways in follow the same rules.
  const head = [table.dateName, ...table.columns.map((c) => c.name)];
  const lower = head.map((h) => h.toLowerCase());
  const errors: { row: number; column: string; problem: string }[] = [];
  const records = [head];
  rows.forEach((row, i) => {
    const rec = new Array<string>(head.length).fill('');
    if (!row || typeof row !== 'object' || Array.isArray(row)) errors.push({ row: i + 1, column: '', problem: 'is not an object' });
    else
      for (const [k, v] of Object.entries(row)) {
        const at = lower.indexOf(k.toLowerCase());
        if (at < 0) errors.push({ row: i + 1, column: k.slice(0, 60), problem: 'is not a column of this table' });
        else if (v === null) continue;
        else if (typeof v === 'string' || typeof v === 'number') rec[at] = String(v);
        else errors.push({ row: i + 1, column: k, problem: 'has to be text or a number' });
      }
    records.push(rec);
  });
  const at = (id: string) => table.columns.findIndex((c) => c.id === id) + 1;
  const map: FieldMap = {
    date: 0,
    c: table.columns.filter((c) => c.kind === 'category').map((c) => at(c.id)),
    n: table.columns.filter((c) => c.kind !== 'category').map((c) => ({ index: at(c.id), scale: c.scale })),
    key: null
  };
  const out = convertRows(records, records.map((_, i) => i), map, zone, 'mdy');
  errors.push(...out.errors.map((e) => ({ row: e.line, column: e.column, problem: e.problem })));
  // A batch counts as a whole or not at all, so a fixed batch can be resent.
  if (errors.length) return reply(422, { error: 'No rows were added. Fix these and send the batch again.', errors: errors.slice(0, 50) });
  try {
    const r = await addBatch(found.ws, table, out.rows, batch, newId(), found.name);
    return reply(200, r.duplicate ? { added: 0, duplicate: true } : { added: out.rows.length, duplicate: false });
  } catch (e) {
    if (e instanceof UserError) return reply(e.status, { error: e.message });
    throw e;
  }
}

export async function pictureResponse(id: string): Promise<Response> {
  const missing = () => new Response('Not found', { status: 404 });
  if (!/^[0-9a-f]{32}$/.test(id)) return missing();
  const [p] = await db.select({ id: t.picture.id }).from(t.picture).where(eq(t.picture.id, id));
  const file = p && (await env.STORAGE.get(`pictures/${id}.png`));
  if (!file) return missing();
  return new Response(file.body, {
    headers: { 'content-type': 'image/png', 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' }
  });
}
