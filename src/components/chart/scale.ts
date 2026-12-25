import { useCallback, useRef, useState } from 'react';
import { monthStartOf, nextMonth, showDay, weekStartOf, weekday, ymd, type Day, type Range } from '~/core/dates';
import type { Note } from '~/core/types';

/** Round steps for a quiet axis: 3 to 5 lines, zero included. */
export function yTicks(min: number, max: number, want = 4): number[] {
  const size = max - min || 1;
  const raw = size / want;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => size / s <= want) ?? 10 * p;
  const out: number[] = [];
  for (let k = Math.ceil(min / step - 1e-9); k * step <= max + 1e-9; k++) out.push(+(k * step).toPrecision(12));
  return out;
}

export type XTick = { day: Day; label: string; strong: boolean };
/** Dates people name: days, then week starts, then months. */
export function xTicks(view: Range, width: number, weekStart: number): XTick[] {
  const days = view.to - view.from + 1;
  const from = Math.floor(view.from) - 1;
  const to = Math.ceil(view.to) + 1;
  const px = width / days;
  const out: XTick[] = [];
  if (px * 7 < 46) {
    const every = [1, 2, 3, 6, 12].find((k) => px * 30.4 * k >= 44) ?? 12;
    for (let m = monthStartOf(from); m <= to; m = nextMonth(m)) {
      const { m: month, y } = ymd(m);
      if ((month - 1) % every) continue;
      out.push({ day: m, label: month === 1 || every === 12 ? String(y) : showDay(m, 'month'), strong: month === 1 });
    }
    return out;
  }
  if (px >= 46) {
    const wide = px >= 74;
    for (let d = from; d <= to; d++) out.push({ day: d, label: showDay(d, wide ? 'week' : 'short'), strong: weekday(d) === weekStart });
    return out;
  }
  const every = px * 7 >= 46 ? 1 : 2;
  for (let d = weekStartOf(from, weekStart), k = 0; d <= to; d += 7, k++) if (!(Math.round(d / 7) % every)) out.push({ day: d, label: showDay(d, 'short'), strong: false });
  return out;
}

/** Pushes labels apart, keeping their order, inside a top and a bottom. */
export function spread(ys: number[], gap: number, top: number, bottom: number): number[] {
  const order = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  let last = top - gap;
  for (const o of order) last = o.y = Math.max(o.y, last + gap);
  let next = bottom + gap;
  for (const o of [...order].reverse()) next = o.y = Math.min(o.y, next - gap);
  const out = [...ys];
  for (const o of order) out[o.i] = o.y;
  return out;
}

/** Width of condensed text, close enough to avoid collisions. */
export const textWidth = (s: string, size = 12) => s.length * size * 0.455;
export const cut = (s: string, width: number, size = 12) => {
  const n = Math.floor(width / (size * 0.455));
  return s.length <= n ? s : `${s.slice(0, Math.max(1, n - 1)).trimEnd()}…`;
};

export function useWidth(): [(el: HTMLElement | null) => void, number] {
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLElement | null) => {
    ro.current?.disconnect();
    if (!el) return;
    setW(Math.floor(el.clientWidth));
    ro.current = new ResizeObserver(() => setW(Math.floor(el.clientWidth)));
    ro.current.observe(el);
  }, []);
  return [ref, w];
}

export const categoryColor = (key: string, shown: string[]) => {
  const i = [...shown].sort().indexOf(key);
  return i < 0 || i > 5 ? 'var(--cat-rest)' : `var(--cat-${i + 1})`;
};

/** Notes in view, with text where it fits and a bare pin where it doesn't. */
export function placeNotes(notes: Note[], x: (day: number) => number, left: number, right: number, words: boolean) {
  let end = -Infinity;
  return notes
    .map((n) => ({ note: n, a: x(n.from - 0.5), b: x(n.to + 0.5) }))
    .filter((p) => p.b >= left && p.a <= right)
    .map((p) => {
      const a = Math.max(p.a, left);
      const b = Math.min(p.b, right);
      const mid = (a + b) / 2;
      const w = textWidth(p.note.text) + 6;
      const flip = a + w > right;
      const start = flip ? Math.max(left, b - w) : a;
      const fits = words && start > end + 8 && w <= right - left;
      if (fits) end = start + w;
      else end = Math.max(end, b);
      return { note: p.note, a, b, mid, text: fits ? p.note.text : '', tx: flip ? b : a, anchor: flip ? ('end' as const) : ('start' as const) };
    });
}
