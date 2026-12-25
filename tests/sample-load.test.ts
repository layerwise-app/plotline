import { beforeEach, expect, test } from 'vitest';
import { config } from '~/config';
import { sampleMetrics } from '~/sample/workspace';
import { call, columns, once, person, random, join, row, table, upload, workspace } from './helpers';
import { contents, mixed, none, openWindow, sample, stops, strays, unfinished, wholeSample } from './windows';
import { pace, raw, resetWorld } from './workers';

beforeEach(() => {
  pace.wait = null;
  resetWorld();
});
const count = (t: string, where = '1') => (raw().prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${where}`).get() as { n: number }).n;

test('the sample loads in few calls, and every page agrees with its rows', async () => {
  const w = await wholeSample();
  expect(sample.calls).toBeLessThanOrEqual(12);
  for (const t of Object.values(w.rows)) {
    const days = t.daily.map((d) => JSON.parse(d)).filter((d) => d[0] === '');
    expect(days.reduce((a, d) => a + d[3], 0)).toBe(t.rows.length);
  }
});

test('stopped after any call, it can be removed without a trace, and loaded again', async () => {
  const want = await wholeSample();
  for (const stop of stops(sample.calls).filter((s) => !(s.after === sample.calls - 1 && s.lost === 'answered'))) {
    resetWorld();
    const { owner, ws } = await workspace();
    const first = await openWindow(owner, ws, stop);
    await first.loadSample(first.store, ws).catch(() => {});
    await call(owner, ws, 'sample.remove', {});
    expect([count('data_table'), count('data_row'), count('data_import'), count('import_part'), count('sample_load'), count('daily')], JSON.stringify(stop)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(await unfinished(owner, ws)).toEqual([]);
  }
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  await w.loadSample(w.store, ws);
  expect(contents(ws)).toEqual(want);
});

test('pressed twice, it loads once', async () => {
  const want = await wholeSample();
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  await Promise.all([w.loadSample(w.store, ws), w.loadSample(w.store, ws)]);
  expect(w.calls()).toBe(sample.calls);
  expect(contents(ws)).toEqual(want);
  await w.loadSample(w.store, ws);
  expect(w.calls()).toBe(sample.calls + 1);
  expect(contents(ws)).toEqual(want);
});

test.each([1, 2, 3, 4, 5, 6])('2 windows at once load it once (seed %i)', async (seed) => {
  const want = await wholeSample();
  const { owner, ws } = await workspace();
  const editor = person('Ed');
  join(ws, editor, 'editor');
  const r = random(seed);
  const [a, b] = [await openWindow(owner, ws), await openWindow(editor, ws)];
  mixed(r.next);
  await Promise.all([a.loadSample(a.store, ws), new Promise((ok) => setTimeout(ok, seed * 15)).then(() => b.loadSample(b.store, ws))]);
  pace.wait = null;
  expect(contents(ws)).toEqual(want);
  expect(strays()).toEqual(none);
  expect(count('sample_load')).toBe(0);
});

test('removed while another window loads, it ends up gone', async () => {
  const want = await wholeSample();
  for (const wait of [1, 20, 60, 120]) {
    resetWorld();
    const { owner, ws } = await workspace();
    const [a, b] = [await openWindow(owner, ws), await openWindow(owner, ws)];
    mixed(random(wait).next);
    const load = a.loadSample(a.store, ws).then(() => 'loaded', (e: Error) => e.message);
    await new Promise((ok) => setTimeout(ok, wait));
    await b.store.call('sample.remove', {});
    const end = await load;
    pace.wait = null;
    // Whichever came first, the workspace holds all of it or none of it.
    if (end === 'loaded') expect(contents(ws)).toEqual(want);
    else {
      expect(end).toContain('removed in another window');
      expect([count('data_table'), count('data_row'), count('metric')]).toEqual([0, 0, 0]);
    }
    expect(strays()).toEqual(none);
  }
});

test('a workspace the earlier version left half loaded can be finished or cleared', async () => {
  const want = await wholeSample();
  for (const [done, choice] of [[1, 'finish'], [1, 'remove'], [2, 'finish'], [3, 'finish'], [3, 'remove']] as const) {
    resetWorld();
    const { owner, ws } = await workspace();
    // The same state the live site was in: some tables full, one empty or half sent, nothing else.
    const w = await openWindow(owner, ws);
    await w.loadSample(w.store, ws);
    raw().exec('DELETE FROM metric; DELETE FROM dashboard; DELETE FROM chart; DELETE FROM note; DELETE FROM import_part');
    raw().exec(`UPDATE data_import SET parts = 0, total = 0, fingerprint = NULL, zone = NULL`);
    const ids = (raw().prepare('SELECT id FROM data_table ORDER BY created_at').all() as { id: string }[]).map((x) => x.id);
    if (ids[done]) {
      raw().prepare(`UPDATE data_import SET status = 'open' WHERE table_id = ?`).run(ids[done]);
      raw().prepare('UPDATE data_row SET removed_by = import_id WHERE table_id = ?').run(ids[done]);
      raw().prepare('DELETE FROM daily WHERE table_id = ?').run(ids[done]);
    }
    for (const id of ids.slice(done + 1)) for (const t of ['data_row', 'daily', 'data_import']) raw().prepare(`DELETE FROM ${t} WHERE table_id = ?`).run(id);
    for (const id of ids.slice(done + 1)) raw().prepare('DELETE FROM data_table WHERE id = ?').run(id);
    // Something of the owner's own must survive.
    const mine = await table(owner, ws, 'Mine');
    await upload(owner, ws, mine.id, [row(20000, 'a', 'Orra', 100)]);
    expect((await unfinished(owner, ws)).map((u) => u.kind)).toEqual(['sample']);

    if (choice === 'remove') await call(owner, ws, 'sample.remove', {});
    else {
      const again = await openWindow(owner, ws);
      await again.loadSample(again.store, ws);
    }
    const now = contents(ws);
    expect(now.rows.Mine.rows).toHaveLength(1);
    delete now.rows.Mine;
    expect(now.rows).toEqual(choice === 'finish' ? want.rows : {});
    expect(count('metric')).toBe(choice === 'finish' ? sampleMetrics.length : 0);
    expect(await unfinished(owner, ws)).toEqual([]);
    expect(strays()).toEqual(none);
  }
});

test('a finished sample is left alone, even with its dashboards deleted', async () => {
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws);
  await w.loadSample(w.store, ws);
  for (const d of (await call(owner, ws, 'workspace.get', {})).dashboards) await call(owner, ws, 'dashboard.delete', { id: d.id });
  for (const m of (await call(owner, ws, 'workspace.get', {})).metrics) await call(owner, ws, 'metric.delete', { id: m.id }).catch(() => {});
  expect(await unfinished(owner, ws)).toEqual([]);
  await call(owner, ws, 'sample.remove', {});
  expect((await call(owner, ws, 'workspace.get', {})).tables).toHaveLength(3);
  // Deleting its tables makes room to load it again.
  for (const t of (await call(owner, ws, 'workspace.get', {})).tables) await call(owner, ws, 'table.delete', { id: t.id });
  await w.loadSample(w.store, ws);
  expect((await call(owner, ws, 'workspace.get', {})).tables).toHaveLength(3);
  expect(strays()).toEqual(none);
});

test('a load nobody came back to is cleared after a day', async () => {
  const { owner, ws } = await workspace();
  const w = await openWindow(owner, ws, { after: 4, lost: 'asked' });
  await w.loadSample(w.store, ws).catch(() => {});
  const old = Date.now() - (config.undoHours + 1) * 3_600_000;
  raw().prepare('UPDATE sample_load SET created_at = ?').run(old);
  raw().prepare('UPDATE data_import SET created_at = ?').run(old);
  raw().prepare('UPDATE data_table SET created_at = ?').run(old);
  await call(owner, ws, 'import.start', { table: { name: 'New', dateName: 'Day', columns, keyColumn: null }, mode: 'add', fileName: '', mapped: [], skipped: 0, ...once() });
  expect([count('sample_load'), count('data_table'), count('data_import')]).toEqual([0, 1, 1]);
  expect(strays()).toEqual({ ...none, drafts: 1 });
});

test('viewers are not asked to finish anything', async () => {
  const { owner, ws } = await workspace();
  const viewer = person('Vic');
  join(ws, viewer, 'viewer');
  await call(owner, ws, 'sample.start', {});
  expect((await call(viewer, ws, 'workspace.get', {})).unfinished).toEqual([]);
  expect((await call(viewer, ws, 'workspace.get', {})).tables).toEqual([]);
});
