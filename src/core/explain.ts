import { valueOf, type Measure } from './metrics';
import { decimalsFor, show, showChange, showKey } from './format';
import { REST, type TotalsAnswer } from './types';

/**
 * Splits an integer total over parts in proportion to exact values, so the
 * rounded parts still add up to the rounded total (largest remainder).
 */
export function allocate(total: number, parts: number[]): number[] {
  const out = parts.map((p) => Math.floor(p + 1e-9));
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = parts
    .map((p, i) => ({ i, f: p - Math.floor(p + 1e-9) }))
    .sort((a, b) => b.f - a.f || a.i - b.i);
  if (!order.length) return out;
  for (let k = 0; left > 0; k = (k + 1) % order.length, left--) out[order[k].i]++;
  for (let k = order.length - 1; left < 0; k = (k - 1 + order.length) % order.length, left++)
    out[order[k].i]--;
  return out.map((v) => v + 0);
}

export type Step = {
  key: string;
  state: 'changed' | 'new' | 'gone';
  cur: number | null;
  prev: number | null;
  /** This group's part of the change, in units of 10^-decimals. */
  units: number;
  /** For ratios: how much of `units` is a changed rate, and how much is mix. */
  rateUnits: number;
  mixUnits: number;
};
export type Explanation = {
  kind: 'sum' | 'ratio';
  decimals: number;
  prevUnits: number;
  curUnits: number;
  totalUnits: number;
  cur: number;
  prev: number;
  steps: Step[];
  rateUnits: number;
  mixUnits: number;
  /** 0 when every group moved in proportion; higher when a few stand out. */
  focus: number;
  /** How many groups the remainder holds. */
  folded: number;
  /** Distinct counts can overlap between groups; the remainder says so. */
  overlap: boolean;
};

type Pair = { key: string; t1: number; t0: number; b1: number; b0: number };

function pairs(top: TotalsAnswer, bottom: TotalsAnswer | null): Pair[] {
  const get = (a: TotalsAnswer | null, k: string) => a?.groups.find((g) => g.key === k)?.v ?? [0, 0];
  let keys = top.groups.map((g) => g.key);
  if (bottom) {
    const inTop = new Set(keys);
    const inBottom = new Set(bottom.groups.map((g) => g.key));
    // A key folded away on one side can't stand alone on the other.
    keys = [...new Set([...inTop, ...inBottom])].filter(
      (k) => (inTop.has(k) || !top.folded) && (inBottom.has(k) || !bottom.folded)
    );
  }
  keys = keys.filter((k) => k !== REST);
  const out = keys.map((key) => {
    const [t1, t0] = get(top, key);
    const [b1, b0] = get(bottom, key);
    return { key, t1, t0, b1, b0 };
  });
  const sum = (f: (p: Pair) => number) => out.reduce((a, p) => a + f(p), 0);
  const rest: Pair = {
    key: REST,
    t1: top.all[0] - sum((p) => p.t1),
    t0: top.all[1] - sum((p) => p.t0),
    b1: (bottom?.all[0] ?? 0) - sum((p) => p.b1),
    b0: (bottom?.all[1] ?? 0) - sum((p) => p.b0)
  };
  if (rest.t1 || rest.t0 || rest.b1 || rest.b0) out.push(rest);
  return out;
}

/**
 * Compares two ranges (index 0 is the current one) and splits the difference
 * by group. The parts, including new and vanished groups and the remainder,
 * add up to the total exactly, both in stored units and as displayed.
 *
 * For a ratio, group i has a share w of the bottom and a rate r:
 *   rate effect = (r1 − r0) × (w1 + w0) / 2
 *   mix effect  = (w1 − w0) × ((r1 + r0) / 2 − (R1 + R0) / 2)
 */
export function explain(
  m: Measure,
  top: TotalsAnswer,
  bottom: TotalsAnswer | null,
  maxSteps = 6
): Explanation | null {
  const cur = valueOf(m, top.all[0], bottom?.all[0] ?? null);
  const prev = valueOf(m, top.all[1], bottom?.all[1] ?? null);
  if (cur === null || prev === null) return null;
  const list = pairs(top, bottom);
  const k = 10 ** m.topScale / 10 ** m.bottomScale;
  const ratio = m.bottom !== null;
  const effects = list.map((p) => {
    if (!ratio) return { p, rate: (p.t1 - p.t0) / 10 ** m.topScale, mix: 0 };
    const w1 = p.b1 / bottom!.all[0];
    const w0 = p.b0 / bottom!.all[1];
    let r1 = p.b1 ? p.t1 / p.b1 / k : null;
    let r0 = p.b0 ? p.t0 / p.b0 / k : null;
    // Top without bottom has no rate; its whole effect is kept in the total.
    if (r1 === null && r0 === null)
      return { p, rate: p.t1 / bottom!.all[0] / k - p.t0 / bottom!.all[1] / k, mix: 0 };
    const loose1 = r1 === null ? p.t1 / bottom!.all[0] / k : 0;
    const loose0 = r0 === null ? p.t0 / bottom!.all[1] / k : 0;
    r1 ??= r0!;
    r0 ??= r1;
    return {
      p,
      rate: ((r1 - r0) * (w1 + w0)) / 2 + loose1 - loose0,
      mix: (w1 - w0) * ((r1 + r0) / 2 - (cur + prev) / 2)
    };
  });
  effects.sort((a, b) =>
    a.p.key === REST ? 1 : b.p.key === REST ? -1 : Math.abs(b.rate + b.mix) - Math.abs(a.rate + a.mix) || (a.p.key < b.p.key ? -1 : 1)
  );

  // Fold what doesn't fit into the remainder.
  const own = effects.filter((e) => e.p.key !== REST);
  const rest = effects.find((e) => e.p.key === REST);
  const keep = own.length + (rest ? 1 : 0) <= maxSteps + 1 ? own.length : maxSteps;
  const shown = own.slice(0, keep);
  const small = [...own.slice(keep), ...(rest ? [rest] : [])];
  if (small.length) {
    const z = { p: { key: REST, t1: 0, t0: 0, b1: 0, b0: 0 }, rate: 0, mix: 0 };
    for (const e of small) {
      z.rate += e.rate;
      z.mix += e.mix;
      z.p.t1 += e.p.t1;
      z.p.t0 += e.p.t0;
      z.p.b1 += e.p.b1;
      z.p.b0 += e.p.b0;
    }
    shown.push(z);
  }

  const size = Math.max(Math.abs(cur), Math.abs(prev));
  const unit = m.metric.unit;
  let decimals = decimalsFor(unit, unit === 'percent' ? size * 100 : size);
  if (unit === 'percent') decimals += 2; // stored as a fraction
  else if (ratio && unit === 'number' && size < 100) decimals = 2;
  const f = 10 ** decimals;
  const curUnits = Math.round(cur * f);
  const prevUnits = Math.round(prev * f);
  const totalUnits = curUnits - prevUnits;
  const units = allocate(totalUnits, shown.map((e) => (e.rate + e.mix) * f));
  const steps = shown.map((e, i): Step => {
    const [rateUnits, mixUnits] = ratio ? allocate(units[i], [e.rate * f, e.mix * f]) : [units[i], 0];
    const has1 = ratio ? e.p.b1 !== 0 || e.p.t1 !== 0 : e.p.t1 !== 0;
    const has0 = ratio ? e.p.b0 !== 0 || e.p.t0 !== 0 : e.p.t0 !== 0;
    return {
      key: e.p.key,
      state: has1 && !has0 ? 'new' : has0 && !has1 ? 'gone' : 'changed',
      cur: valueOf(m, e.p.t1, ratio ? e.p.b1 : null),
      prev: valueOf(m, e.p.t0, ratio ? e.p.b0 : null),
      units: units[i],
      rateUnits,
      mixUnits
    };
  });
  // Focus: how far the parts are from an even change across all groups.
  const total = cur - prev;
  let off = 0;
  for (const e of effects) {
    const even = ratio
      ? total * ((e.p.b1 / bottom!.all[0] + e.p.b0 / bottom!.all[1]) / 2)
      : prev ? total * (e.p.t0 / 10 ** m.topScale / prev) : 0;
    off += Math.abs(e.rate + e.mix - even);
  }
  return {
    kind: ratio ? 'ratio' : 'sum',
    decimals,
    prevUnits,
    curUnits,
    totalUnits,
    cur,
    prev,
    steps,
    rateUnits: steps.reduce((a, s) => a + s.rateUnits, 0),
    mixUnits: steps.reduce((a, s) => a + s.mixUnits, 0),
    focus: total ? off / 2 / Math.abs(total) : 0,
    folded: top.folded + Math.max(0, own.length - keep),
    overlap: m.top.agg === 'distinct' && !m.bottom
  };
}

const unitsToValue = (x: Explanation, u: number) => u / 10 ** x.decimals;
const shownDecimals = (m: Measure, x: Explanation) =>
  m.metric.unit === 'percent' ? x.decimals - 2 : x.decimals;
export const showUnits = (m: Measure, x: Explanation, u: number) =>
  show(unitsToValue(x, u), m.metric.unit, shownDecimals(m, x));
export const showUnitChange = (m: Measure, x: Explanation, u: number) =>
  showChange(unitsToValue(x, u), m.metric.unit, shownDecimals(m, x));

/** One plain sentence. It says "accounts for" and never claims a cause. */
export function sentence(m: Measure, x: Explanation, split: string): string {
  const lead = x.steps.find((s) => s.key !== REST);
  const abs = (u: number) => showUnitChange(m, x, Math.abs(u)).replace('+', '');
  if (!x.totalUnits) return `${m.metric.name} did not change.`;
  if (!lead || !lead.units) return `No single ${split.toLowerCase()} stands out.`;
  const word = x.totalUnits < 0 ? 'drop' : 'rise';
  const same = lead.units < 0 === x.totalUnits < 0;
  const verb = lead.state === 'new' ? ', with none in the earlier period,' : lead.state === 'gone' ? ', with none in this period,' : '';
  if (!same) return `${showKey(lead.key)}${verb} moved ${abs(lead.units)} against the ${word} of ${abs(x.totalUnits)}.`;
  if (Math.abs(lead.units) > Math.abs(x.totalUnits))
    return `${showKey(lead.key)}${verb} accounts for more than the whole ${word}: ${abs(lead.units)}, partly offset by the rest.`;
  if (lead.units === x.totalUnits) return `${showKey(lead.key)} accounts for the whole ${word}.`;
  return `${showKey(lead.key)}${verb} accounts for ${abs(lead.units)} of the ${abs(x.totalUnits)} ${word}.`;
}

/** The mix and rate effects of a ratio, in words. */
export function ratioWords(m: Measure, x: Explanation, split: string): string | null {
  if (x.kind !== 'ratio' || !x.totalUnits) return null;
  const s = split.toLowerCase();
  const say = (u: number) => showUnitChange(m, x, u);
  const rate = `${say(x.rateUnits)} comes from the rate itself changing within each ${s}`;
  const mix = `${say(x.mixUnits)} comes from the mix, meaning a different share of each ${s}`;
  return `Of the ${say(x.totalUnits)}, ${rate}, and ${mix}.`;
}
