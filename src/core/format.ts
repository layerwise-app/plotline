import type { Metric, Unit } from './types';
import { REST } from './types';

const cache = new Map<string, Intl.NumberFormat>();
const nf = (decimals: number, money: boolean, compact = false) => {
  const k = `${decimals}${money}${compact}`;
  let f = cache.get(k);
  if (!f) {
    f = new Intl.NumberFormat('en-US', {
      minimumFractionDigits: compact ? 0 : decimals,
      maximumFractionDigits: decimals,
      ...(money ? { style: 'currency', currency: 'USD' } : {}),
      ...(compact ? { notation: 'compact' } : {})
    });
    cache.set(k, f);
  }
  return f;
};

/** A true minus sign lines up with figures. */
const minus = (s: string) => s.replace('-', '−');

/** Decimals worth showing for a value of this size. */
export function decimalsFor(unit: Unit, size: number): number {
  const a = Math.abs(size);
  if (unit === 'percent') return 1;
  if (unit === 'money') return a !== 0 && a < 1000 ? 2 : 0;
  return a === 0 || a >= 100 || Number.isInteger(size) ? 0 : a >= 10 ? 1 : 2;
}

export function show(value: number | null, unit: Unit, decimals = decimalsFor(unit, (value ?? 0) * (unit === 'percent' ? 100 : 1))): string {
  if (value === null || !Number.isFinite(value)) return '–';
  if (unit === 'percent') return minus(`${nf(decimals, false).format(value * 100)}%`);
  return minus(nf(decimals, unit === 'money').format(value));
}

/** A difference with its sign. Percentages differ by points. */
export function showChange(value: number | null, unit: Unit, decimals?: number): string {
  if (value === null || !Number.isFinite(value)) return '–';
  const a = Math.abs(value);
  const d = decimals ?? decimalsFor(unit, unit === 'percent' ? a * 100 : a);
  const body = unit === 'percent' ? `${nf(d, false).format(a * 100)} pts` : nf(d, unit === 'money').format(a);
  const zero = !/[1-9]/.test(body);
  return zero ? body : `${value < 0 ? '−' : '+'}${body}`;
}

export function showPercentChange(cur: number | null, prev: number | null): string {
  if (cur === null || prev === null || prev === 0) return '–';
  const p = ((cur - prev) / Math.abs(prev)) * 100;
  const body = nf(Math.abs(p) < 9.95 ? 1 : 0, false).format(Math.abs(p));
  if (!/[1-9]/.test(body)) return '0%';
  return `${p < 0 ? '−' : '+'}${body}%`;
}

export function showAxis(value: number, unit: Unit): string {
  if (unit === 'percent') return `${+(value * 100).toFixed(1)}%`;
  const big = Math.abs(value) >= 10_000;
  return minus(nf(big ? 1 : Math.abs(value) < 10 && !Number.isInteger(value) ? 2 : 0, unit === 'money', big).format(value));
}

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;

export const showKey = (key: string) => (key === REST ? 'Everything else' : key === '' ? '(blank)' : key);

export const tone = (m: Pick<Metric, 'upIsGood'>, delta: number | null): 'good' | 'bad' | 'flat' =>
  !delta ? 'flat' : delta > 0 === m.upIsGood ? 'good' : 'bad';
