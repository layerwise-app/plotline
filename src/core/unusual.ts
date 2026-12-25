import { config } from '~/config';

/** The rule, as the app explains it. */
export const unusualRule = [
  `Plotline compares each day with the same weekday in the previous ${config.unusual.weeks} weeks.`,
  `It marks the day when the gap to their middle value is more than ${config.unusual.spreads} times their usual spread and at least ${config.unusual.minChange * 100}% of that middle value.`
];

const median = (v: number[]) => {
  const s = [...v].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

export type Unusual = { index: number; value: number; usual: number };

/**
 * `values[i]` is a day's value, or null when the day is missing or partial.
 * The spread is the median absolute deviation, scaled to match a standard
 * deviation, and never less than 3% of the middle value.
 */
export function unusualDays(values: (number | null)[]): Unusual[] {
  const { weeks, minWeeks, spreads, minChange } = config.unusual;
  const out: Unusual[] = [];
  for (let i = minWeeks * 7; i < values.length; i++) {
    const v = values[i];
    if (v === null) continue;
    const past: number[] = [];
    for (let w = 1; w <= weeks; w++) {
      const p = values[i - w * 7];
      if (p !== null && p !== undefined) past.push(p);
    }
    if (past.length < minWeeks) continue;
    const usual = median(past);
    const spread = Math.max(1.4826 * median(past.map((p) => Math.abs(p - usual))), Math.abs(usual) * 0.03);
    const gap = Math.abs(v - usual);
    if (gap > spreads * spread && gap >= Math.abs(usual) * minChange && gap > 0) out.push({ index: i, value: v, usual });
  }
  return out;
}
