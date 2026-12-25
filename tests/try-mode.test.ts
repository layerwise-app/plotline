import { afterEach, expect, test, vi } from 'vitest';
import { freshWorkspace, LocalStore, memoryShelf } from '~/client/local';
import { explain } from '~/core/explain';
import { isoDay, parseDay, type Range } from '~/core/dates';
import type { TotalsAnswer } from '~/core/types';
import { unusualDays } from '~/core/unusual';

const D = (s: string) => parseDay(s)!;
const range = (from: string, to = from): Range => ({ from: D(from), to: D(to) });
afterEach(() => vi.unstubAllGlobals());

async function why(store: LocalStore, metricId: string, split: string, now: Range, shift = now.to - now.from + 1) {
  const r = await store.ask({ chart: null, metricId, split, filters: [], q: 'totals', ranges: [now, { from: now.from - shift, to: now.to - shift }] });
  return explain(r.measure, r.top as TotalsAnswer, r.bottom as TotalsAnswer | null)!;
}

test('a whole session makes no request, and reset brings the sample back', async () => {
  const blocked = vi.fn(() => { throw new Error('Try mode must not use the network.'); });
  vi.stubGlobal('fetch', blocked);
  vi.stubGlobal('XMLHttpRequest', blocked);
  vi.stubGlobal('navigator', { sendBeacon: blocked });
  const shelf = memoryShelf();
  const store = await LocalStore.open(shelf);
  const before = JSON.stringify(store.meta());
  await store.call('note.save', { from: 20700, to: 20700, text: 'Mine' });
  const { id: tableId } = await store.call('table.save', { name: 'Mine', dateName: 'Day', keyColumn: 'c1', columns: [{ id: 'c1', name: 'Id', kind: 'category', scale: 0 }, { id: 'n1', name: 'N', kind: 'number', scale: 0 }] });
  const put = async (mode: 'add' | 'update' | 'replace', n: number) => {
    const { id } = await store.call('import.start', { tableId, mode, fileName: 'a.csv', mapped: ['c1', 'n1'], skipped: 0, parts: 1, total: 1, fingerprint: '0'.repeat(64) });
    await store.call('import.rows', { id, part: 0, rows: [{ day: 20700, hour: null, at: null, c: ['a'], n: [n] }] });
    await store.call('import.commit', { id });
    return id;
  };
  await put('add', 1);
  const id = await put('update', 5);
  const total = () => store.query([{ q: 'totals', part: { tableId, agg: 'sum', column: 'n1', filters: [], split: null }, ranges: [{ from: 20700, to: 20700 }] }])[0] as TotalsAnswer;
  expect(total().all).toEqual([5]);
  await store.call('import.undo', { id });
  expect(total().all).toEqual([1]);
  // What needs an account says so instead of reaching for the server.
  await expect(store.call('invite.send', { email: 'a@example.com', role: 'viewer' })).rejects.toThrow('Create an account');
  await expect(store.call('key.create', { name: 'x' })).rejects.toThrow('Create an account');
  expect((await LocalStore.open(shelf)).meta().notes.some((n) => n.text === 'Mine')).toBe(true);
  await store.reset();
  expect(JSON.stringify(store.meta())).toBe(before);
  expect(blocked).not.toHaveBeenCalled();
});

test('the sample has about 60,000 rows in 3 tables over 18 months', () => {
  const { doc } = freshWorkspace();
  expect(doc.tables).toHaveLength(3);
  const rows = doc.tables.reduce((a, t) => a + t.rows, 0);
  expect(rows).toBeGreaterThan(55_000);
  expect(rows).toBeLessThan(66_000);
  expect(doc.tables[0].lastDay! - doc.tables[0].firstDay!).toBeGreaterThan(540);
});

test('every planted event can be found by asking what changed', async () => {
  const store = await LocalStore.open(memoryShelf());
  // The storm: revenue falls, one route and one ticket type stand out, and 11 sailings are canceled.
  const week = range('2026-10-12', '2026-10-18');
  const storm = await why(store, 'revenue', 'Route', week);
  expect(storm.totalUnits / storm.prevUnits).toBeLessThan(-0.2);
  expect(storm.steps[0]).toMatchObject({ key: 'Norhaven–Orra' });
  expect(storm.steps[0].units / storm.totalUnits).toBeGreaterThan(0.75);
  expect((await why(store, 'revenue', 'Ticket type', week)).steps[0].key).toBe('Car and driver');
  const reasons = await why(store, 'canceled', 'Reason', week);
  expect(reasons).toMatchObject({ cur: 11 });
  expect(reasons.steps[0]).toMatchObject({ key: 'Storm', state: 'new', units: 11 });

  // The booking form: completion falls for 3 days, on phones only, as a rate and not as mix.
  const form = await why(store, 'completion', 'Device', range('2026-06-09', '2026-06-11'), 7);
  expect(form.steps[0].key).toBe('Phone');
  expect(form.steps[0].units / form.totalUnits).toBeGreaterThan(0.9);
  expect(form.rateUnits / form.totalUnits).toBeGreaterThan(0.95);

  // The price change, the new route, and the festival.
  const fare = await why(store, 'carFare', 'Route', range('2026-03-02', '2026-03-08'));
  expect(fare.cur / fare.prev).toBeGreaterThan(1.06);
  const route = await why(store, 'revenue', 'Route', range('2026-05-01', '2026-05-07'));
  expect(route.steps.find((s) => s.key === 'Marrow Bay–Kittering')?.state).toBe('new');
  const fest = await why(store, 'passengers', 'Route', range('2026-08-21', '2026-08-23'), 7);
  expect(fest.steps[0].key).toBe('Norhaven–Orra');
  expect((await why(store, 'passengers', 'Ticket type', range('2026-08-21', '2026-08-23'), 7)).steps[0].key).toBe('Foot passenger');
});

test('the unusual-day rule marks the planted days and little else', async () => {
  const store = await LocalStore.open(memoryShelf());
  const flagged = async (metricId: string) => {
    const r = await store.ask({ chart: null, metricId, split: null, filters: [], q: 'daily', ranges: [] });
    const top = r.top as { from: number; days: number; groups: { v: number[] }[] };
    const bottom = r.bottom as typeof top | null;
    const v = top.groups[0].v.map((x, i) => (i === top.days - 1 ? null : bottom ? x / bottom.groups[0].v[i] : x));
    return unusualDays(v).map((u) => isoDay(top.from + u.index));
  };
  const revenue = await flagged('revenue');
  expect(revenue).toEqual(expect.arrayContaining(['2026-10-13', '2026-10-14', '2026-10-15']));
  expect(await flagged('completion')).toEqual(['2026-06-09', '2026-06-10', '2026-06-11']);
  console.info('revenue marks', revenue.join(' '));
});
