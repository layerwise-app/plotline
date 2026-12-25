import { beforeEach, describe, expect, test } from 'vitest';
import { config } from '~/config';
import { roleRank, type Chart } from '~/core/types';
import { workspacesOf } from '~/server/access';
import { ops, type OpName } from '~/server/ops';
import { acceptInvitation, loadShare, pictureResponse, previewInvitation, queryShare, receiveRows, unlockShare } from '~/server/public';
import { call, join, once, person, row, table, upload, workspace } from './helpers';
import { mail, raw, resetWorld } from './workers';

beforeEach(resetWorld);
const count = (t: string) => (raw().prepare(`SELECT COUNT(*) AS n FROM ${t}`).get() as { n: number }).n;
const chart = (metricId: string, o: Partial<Chart> = {}): Chart => ({ id: 'new', title: 'Sales', type: 'auto', metricIds: [metricId], split: 'City', filters: [], grain: 'auto', w: 3, h: 1, ...o });

async function furnished(name?: string) {
  const { owner, ws } = await workspace(name);
  const t = await table(owner, ws);
  const importId = await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 100), row(20001, 'b', 'Hest', 250)]);
  const metric = (await call(owner, ws, 'metric.save', { name: 'Sales', meaning: '', unit: 'money', upIsGood: true, followed: true, def: { kind: 'base', tableId: t.id, agg: 'sum', column: 'n1', filters: [] } })).id;
  const other = (await call(owner, ws, 'metric.save', { name: 'Items', meaning: '', unit: 'number', upIsGood: true, followed: true, def: { kind: 'base', tableId: t.id, agg: 'sum', column: 'n2', filters: [] } })).id;
  const { id: board, charts } = await call(owner, ws, 'dashboard.save', { name: 'Board', about: '', charts: [chart(metric)] });
  const note = (await call(owner, ws, 'note.save', { from: 20000, to: 20000, text: 'A note' })).id;
  await call(owner, ws, 'key.create', { name: 'Till' });
  const key = (await call(owner, ws, 'keys.list', {}))[0].id;
  const share = (await call(owner, ws, 'share.save', { dashboardId: board, expiresAt: null, allowed: ['City'], fixed: [] })).id;
  return { owner, ws, t, importId, metric, other, board, chartId: charts[0], note, key, share };
}
type World = Awaited<ReturnType<typeof furnished>>;

/** A valid input for every action, aimed at one workspace's records. */
const inputs = (w: World): Record<OpName, unknown> => ({
  'workspace.get': {}, 'workspace.update': { name: 'Taken', timeZone: 'UTC', weekStart: 0 }, 'workspace.delete': { name: 'Ada’s numbers' }, 'workspace.leave': {},
  'members.list': {}, 'member.role': { id: w.owner.id, role: 'viewer' }, 'member.remove': { id: w.owner.id },
  'invite.send': { email: 'x@example.com', role: 'viewer' }, 'invite.revoke': { id: 'x' },
  'table.save': { ...w.t, name: 'Renamed' }, 'table.delete': { id: w.t.id },
  'import.start': { tableId: w.t.id, mode: 'add', fileName: '', mapped: [], skipped: 0, ...once() }, 'import.rows': { id: w.importId, part: 0, rows: [] },
  'import.resume': { id: w.importId }, 'sample.start': {}, 'sample.part': { part: 0 }, 'sample.finish': {}, 'sample.remove': {},
  'import.commit': { id: w.importId }, 'import.cancel': { id: w.importId }, 'import.undo': { id: w.importId }, 'imports.list': {},
  'rows.list': { tableId: w.t.id, range: null, filters: [], search: '', page: 0 }, 'rows.delete': { tableId: w.t.id, ids: [1] },
  query: { queries: [{ q: 'daily', part: { tableId: w.t.id, agg: 'sum', column: 'n1', filters: [], split: null } }] },
  'metric.save': { id: w.metric, name: 'M', meaning: '', unit: 'money', upIsGood: true, followed: false, def: { kind: 'base', tableId: w.t.id, agg: 'sum', column: 'n1', filters: [] } },
  'metric.delete': { id: w.other }, 'dashboard.save': { id: w.board, name: 'B', about: '', charts: [] }, 'dashboard.delete': { id: w.board },
  'note.save': { id: w.note, from: 1, to: 2, text: 'Changed' }, 'note.delete': { id: w.note },
  'keys.list': {}, 'key.create': { name: 'K' }, 'key.revoke': { id: w.key },
  'shares.list': { dashboardId: w.board }, 'share.save': { id: w.share, dashboardId: w.board, expiresAt: null, allowed: [], fixed: [] }, 'share.revoke': { id: w.share },
  'dashboard.email': { dashboardId: w.board, shareId: w.share, to: ['x@example.com'], dates: 'May', search: '', png: 'iVBORw0KGgo=' }
});
const names = Object.keys(ops) as OpName[];
const everything = () =>
  JSON.stringify(['workspace', 'member', 'data_table', 'data_row', 'daily', 'data_import', 'import_part', 'sample_load', 'metric', 'dashboard', 'chart', 'note', 'api_key', 'share', 'invitation'].map((t) => raw().prepare(`SELECT * FROM ${t}`).all()));

describe('every action', () => {
  test.each(names)('%s is closed to people outside the workspace', async (name) => {
    const w = await furnished();
    const stranger = person('Eve');
    const before = everything();
    await expect(call(stranger, w.ws, name, inputs(w)[name] as never)).rejects.toMatchObject({ status: 404 });
    expect(everything()).toBe(before);
  });

  test.each(names.filter((n) => roleRank[ops[n].role] > 0))('%s is blocked for a viewer', async (name) => {
    const w = await furnished();
    const viewer = person('Vic');
    join(w.ws, viewer, 'viewer');
    const before = everything();
    await expect(call(viewer, w.ws, name, inputs(w)[name] as never)).rejects.toMatchObject({ status: 403 });
    expect(everything()).toBe(before);
    expect(mail).toHaveLength(0);
  });

  test.each(names.filter((n) => ops[n].role === 'owner'))('%s is blocked for an editor', async (name) => {
    const w = await furnished();
    const editor = person('Ed');
    join(w.ws, editor, 'editor');
    await expect(call(editor, w.ws, name, inputs(w)[name] as never)).rejects.toMatchObject({ status: 403 });
  });

  // An owner of one workspace names records of another one.
  test.each(names.filter((n) => !['workspace.get', 'workspace.update', 'workspace.delete', 'workspace.leave', 'members.list', 'imports.list', 'keys.list', 'key.create', 'invite.send', 'sample.start', 'sample.part', 'sample.finish', 'sample.remove'].includes(n)))(
    '%s can’t reach another workspace’s records by ID',
    async (name) => {
      const victim = await furnished('Ada');
      const thief = await furnished('Mal');
      const watch = () =>
        JSON.stringify([
          raw().prepare('SELECT * FROM data_row WHERE table_id = ?').all(victim.t.id), raw().prepare('SELECT * FROM data_table WHERE workspace_id = ?').all(victim.ws),
          ...['metric', 'dashboard', 'chart', 'note', 'api_key', 'share', 'data_import', 'member'].map((t) => raw().prepare(`SELECT * FROM ${t} WHERE workspace_id = ?`).all(victim.ws))
        ]);
      const before = watch();
      const out = await call(thief.owner, thief.ws, name, inputs(victim)[name] as never).catch(() => null);
      expect(watch()).toBe(before);
      expect(JSON.stringify(out ?? '')).not.toContain('Orra');
      expect(mail).toHaveLength(0);
    }
  );
});

test('a viewer can still look, filter, and page through rows', async () => {
  const w = await furnished();
  const viewer = person('Vic');
  join(w.ws, viewer, 'viewer');
  expect((await call(viewer, w.ws, 'workspace.get', {})).role).toBe('viewer');
  expect((await call(viewer, w.ws, 'rows.list', { tableId: w.t.id, range: null, filters: [{ column: 'c2', values: ['Orra'] }], search: '', page: 0 })).total).toBe(1);
});

describe('workspaces', () => {
  test('the last owner can’t leave, be removed, or step down', async () => {
    const { owner, ws } = await workspace();
    await expect(call(owner, ws, 'workspace.leave', {})).rejects.toThrow('only owner');
    await expect(call(owner, ws, 'member.role', { id: owner.id, role: 'editor' })).rejects.toThrow('at least 1 owner');
    await expect(call(owner, ws, 'member.remove', { id: owner.id })).rejects.toThrow('at least 1 owner');
    const second = person('Bea');
    join(ws, second, 'owner');
    await call(owner, ws, 'workspace.leave', {});
    await expect(call(second, ws, 'workspace.leave', {})).rejects.toThrow('only owner');
  });

  test('deleting one asks for its name and removes its records only', async () => {
    const a = await furnished('Ada');
    await furnished('Bo');
    await expect(call(a.owner, a.ws, 'workspace.delete', { name: 'ada' })).rejects.toThrow('exactly');
    await call(a.owner, a.ws, 'workspace.delete', { name: 'Ada’s numbers' });
    for (const t of ['workspace', 'member', 'data_table', 'data_import', 'dashboard', 'chart', 'note', 'api_key', 'share']) expect([t, count(t)]).toEqual([t, 1]);
    expect(count('data_row')).toBe(2);
    expect(raw().prepare('SELECT COUNT(DISTINCT table_id) AS n FROM daily').get()).toEqual({ n: 1 });
    expect(await workspacesOf(a.owner)).toHaveLength(1); // a fresh one, never none
  });
});

describe('invitations', () => {
  const invite = async (email: string) => {
    const w = await workspace();
    await call(w.owner, w.ws, 'invite.send', { email, role: 'viewer' });
    return { ...w, token: /invite\/([0-9a-f]{32})/.exec(mail.at(-1)!.text!)![1] };
  };
  test('work once, for the invited address', async () => {
    const guest = person('Gus');
    const { ws, token } = await invite(guest.email);
    expect(await previewInvitation(token)).toMatchObject({ role: 'viewer' });
    expect(raw().prepare('SELECT token_hash FROM invitation').get()).not.toEqual({ token_hash: token });
    await expect(acceptInvitation(person('Eve'), token)).rejects.toMatchObject({ status: 403 });
    await acceptInvitation(guest, token);
    expect((await call(guest, ws, 'workspace.get', {})).role).toBe('viewer');
    await expect(acceptInvitation(guest, token)).rejects.toMatchObject({ status: 404 });
  });
  test('expire in 7 days and can be taken back', async () => {
    const guest = person('Gus');
    const a = await invite(guest.email);
    raw().prepare('UPDATE invitation SET expires_at = expires_at - ?').run(config.invitationDays * 86_400_000 + 1000);
    await expect(acceptInvitation(guest, a.token)).rejects.toMatchObject({ status: 404 });
    const b = await invite(guest.email);
    const list = await call(b.owner, b.ws, 'members.list', {});
    await call(b.owner, b.ws, 'invite.revoke', { id: list.invitations[0].id });
    await expect(acceptInvitation(guest, b.token)).rejects.toMatchObject({ status: 404 });
  });
  test('names are escaped in the email', async () => {
    const { owner, ws } = await workspace('<img src=x>');
    await call(owner, ws, 'invite.send', { email: 'a@example.com', role: 'editor' });
    expect(mail[0].html).not.toContain('<img src=x>');
  });
});

describe('share links', () => {
  const token = (w: World) => (raw().prepare('SELECT token FROM share WHERE id = ?').get(w.share) as { token: string }).token;
  const ask = (w: World, o = {}) => ({ asks: [{ chartId: w.chartId, metricId: w.metric, split: 'City', filters: [], q: 'totals', ranges: [{ from: 20000, to: 20001 }], ...o }] });

  test('have 128 random bits and open only their dashboard', async () => {
    const w = await furnished();
    expect(token(w)).toMatch(/^[0-9a-f]{32}$/);
    const s = await loadShare(token(w), null);
    if (s.state !== 'open') throw new Error('expected an open link');
    expect(s.meta.metrics.map((m) => m.name)).toEqual(['Sales']);
    expect(s.meta.tables[0].columns.map((c) => c.name)).not.toContain('Order');
    expect((await queryShare(token(w), null, ask(w)))[0].top).toMatchObject({ all: [350] });
    await expect(queryShare(token(w), null, ask(w, { metricId: w.other }))).rejects.toMatchObject({ status: 403 });
    await expect(queryShare(token(w), null, ask(w, { chartId: 'x' }))).rejects.toMatchObject({ status: 403 });
  });
  test('allow only the filters their owner chose, and always apply the fixed ones', async () => {
    const w = await furnished();
    await call(w.owner, w.ws, 'share.save', { id: w.share, dashboardId: w.board, expiresAt: null, allowed: [], fixed: [{ column: 'City', values: ['Orra'] }] });
    expect((await queryShare(token(w), null, ask(w)))[0].top).toMatchObject({ all: [100] });
    await expect(queryShare(token(w), null, ask(w, { filters: [{ column: 'City', values: ['Hest'] }] }))).rejects.toMatchObject({ status: 403 });
    await expect(queryShare(token(w), null, ask(w, { split: 'Order' }))).rejects.toMatchObject({ status: 403 });
  });
  test('close when revoked or expired', async () => {
    const w = await furnished();
    raw().prepare('UPDATE share SET expires_at = ?').run(Date.now() - 1);
    expect((await loadShare(token(w), null)).state).toBe('closed');
    await expect(queryShare(token(w), null, ask(w))).rejects.toMatchObject({ status: 404 });
    raw().prepare('UPDATE share SET expires_at = NULL').run();
    expect((await loadShare(token(w), null)).state).toBe('open');
    await call(w.owner, w.ws, 'share.revoke', { id: w.share });
    expect((await loadShare(token(w), null)).state).toBe('closed');
    await expect(queryShare(token(w), null, ask(w))).rejects.toMatchObject({ status: 404 });
    expect((await loadShare('0'.repeat(32), null)).state).toBe('closed');
  });
  test('with a password stay shut without it, and slow down guessing', async () => {
    const w = await furnished();
    await call(w.owner, w.ws, 'share.save', { id: w.share, dashboardId: w.board, password: 'harbor lights', expiresAt: null, allowed: [], fixed: [] });
    expect((await loadShare(token(w), null)).state).toBe('locked');
    await expect(queryShare(token(w), 'guess', ask(w))).rejects.toMatchObject({ status: 401 });
    const { pass } = await unlockShare(token(w), 'harbor lights');
    expect((await loadShare(token(w), pass)).state).toBe('open');
    for (let i = 0; i < config.passwordTriesPerMinute - 1; i++) await expect(unlockShare(token(w), 'wrong!')).rejects.toMatchObject({ status: 401 });
    await expect(unlockShare(token(w), 'harbor lights')).rejects.toMatchObject({ status: 429 });
    // A new password ends every earlier pass.
    await call(w.owner, w.ws, 'share.save', { id: w.share, dashboardId: w.board, password: 'another one', expiresAt: null, allowed: [], fixed: [] });
    expect((await loadShare(token(w), pass)).state).toBe('locked');
  });
});

describe('sending rows', () => {
  const send = (key: string, body: unknown) =>
    receiveRows(new Request('https://plotline.test/api/rows', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: JSON.stringify(body) }));
  const batch = (id: string, rows: unknown[] = [{ Day: '2026-05-14', Order: 'z1', City: 'Orra', Amount: '12.50', Items: 2 }]) => ({ table: 'Orders', batch: id, rows });

  test('the same batch counts once, even when sent at the same time', async () => {
    const w = await furnished();
    const { key } = await call(w.owner, w.ws, 'key.create', { name: 'Shop' });
    const out = await Promise.all([send(key, batch('b1')), send(key, batch('b1')), send(key, batch('b1'))]);
    expect(((await Promise.all(out.map((r) => r.json()))) as { added: number }[]).filter((x) => x.added === 1)).toHaveLength(1);
    expect(await (await send(key, batch('b1'))).json()).toEqual({ added: 0, duplicate: true });
    expect(await (await send(key, batch('b2'))).json()).toEqual({ added: 1, duplicate: false });
    expect(count('data_row')).toBe(4);
    expect(raw().prepare("SELECT s1, rows FROM daily WHERE slot = '' ORDER BY day DESC").get()).toEqual({ s1: 2500, rows: 2 });
  });
  test('a batch with an error adds nothing and can be resent', async () => {
    const w = await furnished();
    const { key } = await call(w.owner, w.ws, 'key.create', { name: 'Shop' });
    const r = await send(key, batch('b1', [{ Day: '2026-05-14', City: 'Orra' }, { Day: 'soon', Town: 'x' }]));
    expect(r.status).toBe(422);
    expect(((await r.json()) as { errors: unknown }).errors).toEqual([{ row: 2, column: 'Town', problem: 'is not a column of this table' }, { row: 2, column: 'Day', problem: 'is not a date Plotline can read' }]);
    expect((await send(key, batch('b1'))).status).toBe(200);
  });
  test('keys are stored hashed, reach 1 workspace, stop when revoked, and are limited by the minute', async () => {
    const a = await furnished('Ada');
    const b = await furnished('Bo');
    const { key } = await call(b.owner, b.ws, 'key.create', { name: 'Shop' });
    expect(JSON.stringify(raw().prepare('SELECT * FROM api_key').all())).not.toContain(key);
    expect((await send(key, { ...batch('x'), table: a.t.id })).status).toBe(404);
    expect((await send('plot_' + '0'.repeat(48), batch('x'))).status).toBe(401);
    let last = 0;
    for (let i = 0; i < config.requestsPerMinutePerKey; i++) last = (await send(key, batch(`r${i}`))).status;
    expect(last).toBe(429);
    const { id } = (await call(b.owner, b.ws, 'keys.list', {})).find((k) => k.name === 'Shop')!;
    await call(b.owner, b.ws, 'key.revoke', { id });
    expect((await send(key, batch('y'))).status).toBe(401);
  });
  test('requests over 5,000 rows are refused', async () => {
    const w = await furnished();
    const { key } = await call(w.owner, w.ws, 'key.create', { name: 'Shop' });
    expect((await send(key, batch('big', new Array(5001).fill({ Day: '2026-05-14' })))).status).toBe(413);
  });
});

test('a dashboard goes to 10 addresses at most, and 50 emails a day per workspace', async () => {
  const w = await furnished();
  const to = (n: number, k = 0) => Array.from({ length: n }, (_, i) => `p${k}-${i}@example.com`);
  const input = { dashboardId: w.board, shareId: w.share, dates: 'Oct 12–18, 2026', search: '', png: 'iVBORw0KGgo=' };
  await expect(call(w.owner, w.ws, 'dashboard.email', { ...input, to: to(11) })).rejects.toThrow('at most 10');
  for (let k = 0; k < 5; k++) await call(w.owner, w.ws, 'dashboard.email', { ...input, to: to(10, k) });
  const over = await call(w.owner, w.ws, 'dashboard.email', { ...input, to: ['late@example.com'] });
  expect(over).toEqual([{ to: 'late@example.com', sent: false, problem: 'This workspace has sent 50 emails today. Try again tomorrow.' }]);
  expect(mail).toHaveLength(50);
  const id = /api\/picture\/([0-9a-f]{32})/.exec(mail[0].html!)![1];
  expect((await pictureResponse(id)).status).toBe(200);
  expect((await pictureResponse('0'.repeat(32))).status).toBe(404);
  await expect(call(w.owner, w.ws, 'dashboard.email', { ...input, to: to(1), png: 'aGVsbG8=' })).rejects.toThrow('PNG');
});

test('limits on tables and rows hold', async () => {
  const w = await furnished();
  for (let i = 0; i < config.tablesPerWorkspace - 1; i++) await table(w.owner, w.ws, `T${i}`);
  await expect(table(w.owner, w.ws, 'One more')).rejects.toThrow('10 tables');
  raw().prepare("UPDATE daily SET rows = 199999 WHERE slot = '' AND day = 20000").run();
  await expect(upload(w.owner, w.ws, w.t.id, [row(20005, 'q', 'Selk', 1)])).rejects.toThrow('200,000');
});
