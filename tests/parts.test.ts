import { beforeEach, expect, test } from 'vitest';
import { config } from '~/config';
import { cutRows } from '~/core/parts';
import { call, once, row, table, workspace } from './helpers';
import { raw, resetWorld } from './workers';

beforeEach(resetWorld);
const rows = Array.from({ length: 35_000 }, (_, i) => row(20000 + (i % 400), `o${i}`, 'Orra', i));

test('parts are cut in the same places, by rows and by size', async () => {
  const cut = await cutRows(rows);
  expect(cut.ends).toEqual([10_000, 20_000, 30_000, 35_000]);
  expect((await cutRows(rows.slice())).hash).toBe(cut.hash);
  expect((await cutRows([...rows.slice(0, -1), row(20000, 'o', 'Orra', 1)])).hash).not.toBe(cut.hash);
  expect((await cutRows([])).ends).toEqual([]);
});

test('the widest rows stay inside the limits of D1, which the test database enforces', async () => {
  const wide = Array.from({ length: 16_000 }, (_, i) => row(20000, `${'界'.repeat(config.categoryLength - 6)}${i}`, '界'.repeat(config.categoryLength), i));
  const { ends } = await cutRows(wide);
  expect(ends.length).toBeGreaterThan(2);
  expect(ends.at(-1)).toBe(wide.length);
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  const { id } = await call(owner, ws, 'import.start', { tableId: t.id, mode: 'add', fileName: '', mapped: [], skipped: 0, ...once(), parts: ends.length, total: wide.length });
  for (const [part, end] of ends.entries()) await call(owner, ws, 'import.rows', { id, part, rows: wide.slice(ends[part - 1] ?? 0, end) });
  await call(owner, ws, 'import.commit', { id });
  expect(raw().prepare('SELECT COUNT(*) AS n, SUM(n1) AS s FROM data_row WHERE removed_by IS NULL').get()).toEqual({ n: 16_000, s: (16_000 * 15_999) / 2 });
});
