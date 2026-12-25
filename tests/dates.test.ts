import { beforeEach, describe, expect, test } from 'vitest';
import { bins, compareRange, dayInZone, isoDay, parseDay, showRange, weekStartOf, weekday, zoneSegments } from '~/core/dates';
import { points, sumBefore, toSeries, type Measure } from '~/core/metrics';
import { unusualDays } from '~/core/unusual';
import { call, table, upload, workspace } from './helpers';
import { raw, resetWorld } from './workers';

beforeEach(resetWorld);
const D = (s: string) => parseDay(s)!;
const at = (s: string) => Date.parse(s);

test('an instant falls on the workspace’s day, not on the UTC day', () => {
  const t = at('2026-05-14T02:30:00Z');
  expect(isoDay(dayInZone(t, 'America/Halifax').day)).toBe('2026-05-13');
  expect(dayInZone(t, 'America/Halifax').hour).toBe(23);
  expect(isoDay(dayInZone(t, 'Asia/Tokyo').day)).toBe('2026-05-14');
  expect(isoDay(dayInZone(t, 'Asia/Kolkata').day)).toBe('2026-05-14');
});

test('days with a clock change stay whole', () => {
  // New York: 23 hours on March 8 and 25 hours on November 1, 2026.
  const count = (from: string, hours: number, zone: string) => {
    const seen = new Map<string, number>();
    for (let h = 0; h < hours; h++) {
      const d = isoDay(dayInZone(at(from) + h * 3_600_000, zone).day);
      seen.set(d, (seen.get(d) ?? 0) + 1);
    }
    return seen;
  };
  expect(count('2026-03-08T05:00:00Z', 47, 'America/New_York')).toEqual(new Map([['2026-03-08', 23], ['2026-03-09', 24]]));
  expect(count('2026-11-01T04:00:00Z', 49, 'America/New_York')).toEqual(new Map([['2026-11-01', 25], ['2026-11-02', 24]]));
});

test('offset segments agree with the calendar on both sides of a clock change', () => {
  const from = at('2025-10-20T00:10:00Z');
  const to = at('2026-11-20T00:00:00Z');
  for (const zone of ['America/New_York', 'Australia/Lord_Howe', 'Asia/Kolkata', 'Europe/London']) {
    const seg = zoneSegments(from, to, zone);
    for (let t = from; t <= to; t += 3_600_000 * 7 + 60_000) {
      const s = seg.find((x) => t >= x.from && t < x.to)!;
      expect(Math.floor((t + s.offset * 60_000) / 86_400_000)).toBe(dayInZone(t, zone).day);
    }
  }
});

test('changing the time zone moves timed rows and their summaries, and leaves plain dates', async () => {
  const { owner, ws } = await workspace();
  const t = await table(owner, ws);
  const times = ['2026-03-08T04:30:00Z', '2026-03-08T07:30:00Z', '2026-11-01T05:30:00Z', '2026-11-02T04:59:00Z'];
  await upload(owner, ws, t.id, [
    ...times.map((x, i) => ({ ...dayInZone(at(x), 'UTC'), at: at(x), c: [`o${i}`, 'Orra'], n: [100, 1] })),
    { day: D('2026-03-08'), hour: null, at: null, c: ['plain', 'Orra'], n: [100, 1] }
  ]);
  await call(owner, ws, 'workspace.update', { name: 'N', timeZone: 'America/New_York', weekStart: 0 });
  const rows = raw().prepare('SELECT c1, day, hour FROM data_row ORDER BY id').all() as { c1: string; day: number; hour: number | null }[];
  expect(rows.map((r) => [isoDay(r.day), r.hour])).toEqual([
    ...times.map((x) => { const d = dayInZone(at(x), 'America/New_York'); return [isoDay(d.day), d.hour]; }), ['2026-03-08', null]
  ]);
  const days = raw().prepare("SELECT day, rows FROM daily WHERE slot = '' ORDER BY day").all() as { day: number; rows: number }[];
  expect(days.map((d) => [isoDay(d.day), d.rows])).toEqual([['2026-03-07', 1], ['2026-03-08', 2], ['2026-11-01', 2]]);
});

describe('weeks', () => {
  test('follow the chosen first day', () => {
    const wed = D('2026-10-14');
    expect(weekday(wed)).toBe(3);
    expect(isoDay(weekStartOf(wed, 0))).toBe('2026-10-11');
    expect(isoDay(weekStartOf(wed, 1))).toBe('2026-10-12');
    expect(isoDay(weekStartOf(wed, 6))).toBe('2026-10-10');
  });
  test('cut by the range are marked', () => {
    const b = bins({ from: D('2026-10-14'), to: D('2026-10-27') }, 'week', 1);
    expect(b.map((x) => [isoDay(x.from), isoDay(x.to), x.whole])).toEqual([
      ['2026-10-14', '2026-10-18', false], ['2026-10-19', '2026-10-25', true], ['2026-10-26', '2026-10-27', false]
    ]);
  });
});

test('comparisons line up weekdays', () => {
  const week = { from: D('2026-10-12'), to: D('2026-10-18') };
  expect(compareRange(week, { kind: 'previous' })).toEqual({ from: week.from - 7, to: week.to - 7 });
  expect(weekday(compareRange(week, { kind: 'year' }).from)).toBe(weekday(week.from));
  expect(compareRange({ from: week.from, to: week.from }, { kind: 'previous' }).from).toBe(week.from - 7);
  expect(showRange(week)).toBe('Oct 12–18, 2026');
});

test('missing, partial, and zero days are 3 different things', () => {
  const m = { topScale: 0, bottom: null, bottomScale: 0 } as unknown as Measure;
  const s = toSeries(m, { from: 100, days: 4, groups: [{ key: '', v: [5, 0, 0, 2] }], present: [3, 1, 0, 1] }, null);
  const p = points(s, [''], { from: 100, to: 104 }, 'day', 1, (d) => d === 103);
  expect(p.map((x) => [x.value, x.state])).toEqual([[5, 'ok'], [0, 'ok'], [null, 'missing'], [2, 'partial'], [null, 'missing']]);
});

test('unusual days use the same weekday, so a quiet Sunday is not marked', () => {
  const v: (number | null)[] = Array.from({ length: 70 }, (_, i) => (i % 7 === 0 ? 20 : 100) + (i % 3));
  expect(unusualDays(v)).toEqual([]);
  v[66] = 40;
  v[67] = null;
  expect(unusualDays(v).map((u) => u.index)).toEqual([66]);
});

test('a period from before the data starts is unknown, not 0', () => {
  const m = { metric: {}, top: { agg: 'sum' }, bottom: null, topScale: 0, bottomScale: 0, missing: [] } as unknown as Measure;
  const s = toSeries(m, { from: 100, days: 4, groups: [{ key: '', v: [5, 0, 0, 2] }], present: [3, 1, 0, 1] }, null);
  expect(sumBefore(s, [''], { from: 90, to: 99 })).toBeNull();
  expect(sumBefore(s, [''], { from: 99, to: 101 })).toBeNull();
  expect(sumBefore(s, [''], { from: 101, to: 102 })).toBe(0);
});
