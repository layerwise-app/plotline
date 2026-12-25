import { describe, expect, test } from 'vitest';
import { allocate, explain, sentence } from '~/core/explain';
import type { Measure } from '~/core/metrics';
import { REST, type Metric, type Part, type TotalsAnswer, type Unit } from '~/core/types';
import { random } from './helpers';

const part: Part = { tableId: 't', agg: 'sum', column: 'n1', filters: [], split: 'c1' };
const m = (unit: Unit, ratio: boolean, topScale = 2): Measure => ({
  metric: { id: 'm', name: 'Revenue', unit, upIsGood: true, meaning: '', followed: false, position: 0, def: {} as Metric['def'] },
  top: part, topScale, bottom: ratio ? part : null, bottomScale: 0, missing: []
});
const answer = (groups: [string, number, number][], extra: [number, number] = [0, 0], folded = 0): TotalsAnswer => ({
  groups: groups.map(([key, a, b]) => ({ key, v: [a, b] })),
  all: [0, 1].map((i) => groups.reduce((s, g) => s + (g[i + 1] as number), 0) + extra[i]),
  rows: [0, 0], folded
});
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0);

test('rounded parts always add up to the rounded total', () => {
  const r = random(9);
  for (let i = 0; i < 3000; i++) {
    const parts = Array.from({ length: r.int(1, 9) }, () => (r.next() - 0.5) * 10 ** r.int(0, 6));
    const total = Math.round(sum(parts)) + 0;
    const out = allocate(total, parts);
    expect(sum(out)).toBe(total);
    out.forEach((v, k) => expect(Math.abs(v - parts[k])).toBeLessThan(1.0001));
  }
});

describe('contributions', () => {
  test.each([1, 2, 3, 4])('sums add up exactly, with new, vanished, and folded groups (seed %i)', (seed) => {
    const r = random(seed);
    for (let i = 0; i < 800; i++) {
      const groups = Array.from({ length: r.int(1, 14) }, (_, k): [string, number, number] => [
        `g${k}`, r.next() < 0.2 ? 0 : r.int(-900, 900_000), r.next() < 0.2 ? 0 : r.int(0, 900_000)
      ]);
      const folded = r.next() < 0.3 ? 4 : 0;
      const x = explain(m('money', false), answer(groups, folded ? [r.int(0, 9000), r.int(0, 9000)] : [0, 0], folded), null)!;
      expect(sum(x.steps.map((s) => s.units))).toBe(x.totalUnits);
      expect(x.prevUnits + x.totalUnits).toBe(x.curUnits);
      expect(x.steps.length).toBeLessThanOrEqual(7);
    }
  });

  test.each([5, 6, 7])('ratios add up exactly, and so do mix and rate (seed %i)', (seed) => {
    const r = random(seed);
    for (let i = 0; i < 800; i++) {
      const n = r.int(1, 11);
      const bottom = Array.from({ length: n }, (_, k): [string, number, number] => [`g${k}`, r.next() < 0.2 ? 0 : r.int(1, 5000), r.next() < 0.2 ? 0 : r.int(1, 5000)]);
      const top = bottom.map(([k, a, b]): [string, number, number] => [k, Math.floor(a * r.next()), Math.floor(b * r.next())]);
      const x = explain(m('percent', true, 0), answer(top), answer(bottom));
      if (!x) continue;
      expect(sum(x.steps.map((s) => s.units))).toBe(x.totalUnits);
      for (const s of x.steps) expect(s.rateUnits + s.mixUnits).toBe(s.units);
      expect(x.rateUnits + x.mixUnits).toBe(x.totalUnits);
    }
  });

  test('a group with the same rate but a bigger share is all mix', () => {
    // Phones finish 50% and computers 80%, both weeks. Only the shares move.
    const x = explain(m('percent', true, 0), answer([['Phone', 400, 250], ['Computer', 160, 400]]), answer([['Phone', 800, 500], ['Computer', 200, 500]]))!;
    expect(x.cur).toBeCloseTo(0.56);
    expect(x.prev).toBeCloseTo(0.65);
    expect(x.rateUnits).toBe(0);
    expect(x.mixUnits).toBe(x.totalUnits);
  });

  test('a changed rate with steady shares is all rate', () => {
    const x = explain(m('percent', true, 0), answer([['Phone', 50, 300], ['Computer', 400, 400]]), answer([['Phone', 500, 500], ['Computer', 500, 500]]))!;
    expect(x.mixUnits).toBe(0);
    expect(x.steps[0]).toMatchObject({ key: 'Phone', units: x.totalUnits });
  });

  test('new and vanished groups are named as such', () => {
    const x = explain(m('money', false), answer([['Old', 0, 5000_00], ['New', 8000_00, 0], ['Same', 100_00, 100_00]]), null)!;
    expect(x.steps.map((s) => [s.key, s.state, s.units])).toEqual([['New', 'new', 8000], ['Old', 'gone', -5000], ['Same', 'changed', 0]]);
  });

  test('distinct counts that overlap keep a remainder', () => {
    const x = explain(m('number', false, 0), { groups: [{ key: 'A', v: [5, 3] }, { key: 'B', v: [4, 3] }], all: [7, 5], rows: [0, 0], folded: 0 }, null)!;
    expect(x.steps.at(-1)).toMatchObject({ key: REST, units: -1 });
    expect(sum(x.steps.map((s) => s.units))).toBe(2);
  });

  test('a group folded on one side of a ratio moves to the remainder', () => {
    const top = answer([['A', 10, 20]], [5, 5], 3);
    const bottom = answer([['A', 100, 100], ['B', 50, 50]], [10, 10], 2);
    const x = explain(m('percent', true, 0), top, bottom)!;
    expect(x.steps.map((s) => s.key)).toEqual(['A', REST]);
    expect(sum(x.steps.map((s) => s.units))).toBe(x.totalUnits);
  });

  test('sentences say "accounts for" and never name a cause', () => {
    const x = explain(m('money', false), answer([['Orra', 1000_00, 9000_00], ['Hest', 4000_00, 5000_00]]), null)!;
    const s = sentence(m('money', false), x, 'Route');
    expect(s).toBe('Orra accounts for $8,000 of the $9,000 drop.');
    expect(s).not.toMatch(/because|caused|due to/i);
  });
});
