import { beforeEach, expect, test } from 'vitest';
import { append, answer, emptyColumns } from '~/client/engine';
import type { Part, Query, TableDef } from '~/core/types';
import { generateSample, sampleTables } from '~/sample/generate';
import { tableIn } from '~/server/access';
import { runQueries } from '~/server/data';
import { call, once, random, row, table, upload, workspace } from './helpers';
import { raw, resetWorld } from './workers';

beforeEach(resetWorld);

/** Recomputes every summary from the live rows, without the app's SQL. */
function expectMatch(t: TableDef) {
  const rows = raw().prepare('SELECT * FROM data_row WHERE table_id = ? AND removed_by IS NULL').all(t.id) as Record<string, any>[];
  const want = new Map<string, number[]>();
  for (const r of rows)
    for (const [slot, value] of [['', ''], ['c1', r.c1], ['c2', r.c2]]) {
      const k = JSON.stringify([slot, r.day, value]);
      const v = want.get(k) ?? [0, 0, 0, 0, 0];
      want.set(k, [v[0] + 1, v[1] + (r.n1 ?? 0), v[2] + (r.n1 === null ? 0 : 1), v[3] + (r.n2 ?? 0), v[4] + (r.n2 === null ? 0 : 1)]);
    }
  const have = new Map(
    (raw().prepare('SELECT * FROM daily WHERE table_id = ?').all(t.id) as Record<string, any>[]).map((d) => [
      JSON.stringify([d.slot, d.day, d.value]), [d.rows, d.s1, d.k1, d.s2, d.k2]
    ])
  );
  expect([...have].sort()).toEqual([...want].sort());
  return rows.length;
}

test.each([1, 2, 3, 4, 5, 6])('summaries equal the rows after random imports, updates, undo, and deletes (seed %i)', async (seed) => {
  const r = random(seed);
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  const cities = ['Orra', 'Hest', '', 'Selk'];
  const undoable: string[] = [];
  const snapshots = new Map<string, string>();
  const snap = () => JSON.stringify(raw().prepare('SELECT * FROM daily WHERE table_id = ? ORDER BY slot, day, value').all(t.id));
  let most = 0;
  for (let step = 0; step < 40; step++) {
    const kind = r.pick(['add', 'add', 'replace', 'update', 'update', 'undo', 'undo', 'delete'] as const);
    const before = snap();
    if (kind === 'undo') {
      const id = undoable.pop();
      if (id) {
        await call(owner, ws, 'import.undo', { id });
        // Undoing the latest change restores exactly what was there.
        expect(snap()).toBe(snapshots.get(id));
      }
    } else if (kind === 'delete') {
      const ids = (raw().prepare('SELECT id FROM data_row WHERE table_id = ? AND removed_by IS NULL').all(t.id) as { id: number }[]).filter(() => r.next() < 0.2).map((x) => x.id);
      if (ids.length) {
        const { id } = await call(owner, ws, 'rows.delete', { tableId: t.id, ids });
        undoable.push(id);
        snapshots.set(id, before);
      }
    } else {
      const used = new Set<string>();
      const rows = Array.from({ length: r.int(1, 30) }, () => {
        let key = `o${r.int(1, 90)}`;
        while (used.has(key)) key = `o${r.int(1, 90)}`;
        used.add(key);
        return row(r.int(20000, 20012), key, r.pick(cities), r.next() < 0.1 ? null : r.int(-5000, 90000), r.next() < 0.1 ? null : r.int(0, 9));
      });
      // Half of the updates leave out the city and the items.
      const id = await upload(owner, ws, t.id, rows, kind, kind === 'update' && r.next() < 0.5 ? ['c1', 'n1'] : undefined);
      undoable.push(id);
      snapshots.set(id, before);
    }
    most = Math.max(most, expectMatch(t));
  }
  expect(most).toBeGreaterThan(20);
});

test('staged rows count nowhere until the upload is finished', async () => {
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 100)]);
  const { id } = await call(owner, ws, 'import.start', { tableId: t.id, mode: 'replace', fileName: '', mapped: [], skipped: 0, ...once() });
  await call(owner, ws, 'import.rows', { id, part: 0, rows: [row(20001, 'b', 'Hest', 900)] });
  expect((await tableIn(ws, t.id)).lastDay).toBe(20000);
  expectMatch(t);
  await call(owner, ws, 'import.cancel', { id });
  expect(expectMatch(t)).toBe(1);
});

test('an update keeps the cells its file leaves out', async () => {
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 100, 3), row(20000, 'b', 'Hest', 200, 4)]);
  await upload(owner, ws, t.id, [row(20001, 'a', '', 500, null)], 'update', ['c1', 'n1']);
  const { rows } = await call(owner, ws, 'rows.list', { tableId: t.id, range: null, filters: [], search: '', page: 0 });
  expect(rows.map((r) => [r.day, ...r.c, ...r.n])).toEqual([[20001, 'a', 'Orra', 500, 3], [20000, 'b', 'Hest', 200, 4]]);
});

test('an import whose rows were changed later can only be undone after the later one', async () => {
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  const first = await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 100)]);
  const second = await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 300)], 'update');
  await expect(call(owner, ws, 'import.undo', { id: first })).rejects.toThrow('Undo that one first');
  await call(owner, ws, 'import.undo', { id: second });
  await call(owner, ws, 'import.undo', { id: first });
  expect(expectMatch(t)).toBe(0);
});

test('undo ends after 24 hours', async () => {
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  const id = await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 100)]);
  raw().prepare('UPDATE data_import SET created_at = created_at - 90000000').run();
  await expect(call(owner, ws, 'import.undo', { id })).rejects.toThrow('24 hours');
});

test('a new category column gets summaries for old rows', async () => {
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  await upload(owner, ws, t.id, [row(20000, 'a', 'Orra', 100)]);
  await call(owner, ws, 'table.save', { ...t, columns: [...t.columns, { id: 'c3', name: 'Channel', kind: 'category', scale: 0 }] });
  expect(raw().prepare("SELECT rows FROM daily WHERE table_id = ? AND slot = 'c3'").all(t.id)).toHaveLength(1);
});

test('the server and try mode answer every kind of question the same way', async () => {
  const { owner, ws } = await workspace();
  const sample = generateSample();
  const defs: Record<string, TableDef> = {};
  const local: Record<string, ReturnType<typeof emptyColumns>> = {};
  for (const key of ['bookings', 'sailings'] as const) {
    const s = sampleTables[key];
    const { id } = await call(owner, ws, 'table.save', { name: s.name, dateName: s.dateName, columns: s.columns, keyColumn: null });
    const rows = sample[key].filter((r) => r.day > 20600);
    for (let i = 0; i < rows.length; i += 5000) await upload(owner, ws, id, rows.slice(i, i + 5000), 'add', []);
    defs[key] = await tableIn(ws, id);
    local[key] = append(emptyColumns(4, 4), rows, 'x');
  }
  const p = (key: string, agg: Part['agg'], column: string | null, split: string | null = null, filters: Part['filters'] = []): [string, Part] => [key, { tableId: defs[key].id, agg, column, split, filters }];
  const orra = { column: 'c1', values: ['Norhaven–Orra'] };
  const parts = [
    p('bookings', 'sum', 'n3'), p('bookings', 'sum', 'n3', 'c1'), p('bookings', 'sum', 'n3', 'c2', [orra]),
    p('bookings', 'count', null, 'c3', [{ ...orra, not: true }]), p('bookings', 'distinct', 'c1'), p('bookings', 'distinct', 'c4', 'c1'),
    p('sailings', 'filled', 'n4', 'c4'), p('sailings', 'sum', 'n4', 'c2', [orra, { column: 'c4', values: ['Storm', 'Tide'] }]), p('sailings', 'sum', 'n3', 'c1', [orra])
  ];
  const ranges = [{ from: 20738, to: 20744 }, { from: 20731, to: 20737 }];
  for (const [key, part] of parts)
    for (const q of [{ q: 'daily', part }, { q: 'totals', part, ranges }, { q: 'hours', part }] as Query[]) {
      const [server] = await runQueries(Object.values(defs), [q]);
      expect(server, JSON.stringify(q)).toEqual(answer(defs[key], local[key], q));
    }
});
