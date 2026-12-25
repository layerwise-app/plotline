import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { autoGrain, compareRange, type Compare, type Day, type Grain, type Range } from '~/core/dates';
import { clampRange } from '~/core/metrics';

/**
 * One clock for the whole page. `range` is the exact days in use. `view` is
 * what charts draw: it glides after `range`, so a 1-pixel drag that jumps a
 * whole day still looks smooth.
 */
export type TimeState = { range: Range; compare: Compare; grain: Grain | 'auto'; first: Day; last: Day };

const reduced = () => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export class TimeStore {
  state: TimeState;
  view: Range;
  /** True while someone drags the ruler. */
  dragging = false;
  private onState = new Set<() => void>();
  private onView = new Set<() => void>();
  private frame = 0;
  private then = 0;

  constructor(state: TimeState) {
    this.state = { ...state, range: clampRange(state.range, state.first, state.last) };
    this.view = this.state.range;
  }
  watchState = (f: () => void) => (this.onState.add(f), () => void this.onState.delete(f));
  watchView = (f: () => void) => (this.onView.add(f), () => void this.onView.delete(f));
  getState = () => this.state;
  getView = () => this.view;

  set(next: Partial<TimeState>) {
    const s = { ...this.state, ...next };
    s.range = clampRange(s.range, s.first, s.last);
    if (JSON.stringify(s) === JSON.stringify(this.state)) return;
    this.state = s;
    this.onState.forEach((f) => f());
    if (reduced()) {
      this.view = s.range;
      this.onView.forEach((f) => f());
    } else if (!this.frame) {
      this.then = performance.now();
      this.frame = requestAnimationFrame(this.step);
    }
  }
  private step = (now: number) => {
    // Closes the gap at the same pace on any display, about 90 ms to settle.
    const k = 1 - Math.exp(-Math.min(64, Math.max(1, now - this.then)) / 45);
    this.then = now;
    const { from, to } = this.state.range;
    const a = this.view.from + (from - this.view.from) * k;
    const b = this.view.to + (to - this.view.to) * k;
    const near = Math.abs(a - from) < 0.02 && Math.abs(b - to) < 0.02;
    this.view = near ? { from, to } : { from: a, to: b };
    this.onView.forEach((f) => f());
    this.frame = near ? 0 : requestAnimationFrame(this.step);
  };
  stop() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
}

const Time = createContext<TimeStore | null>(null);
export function TimeProvider({ store, children }: { store: TimeStore; children: ReactNode }) {
  useEffect(() => () => store.stop(), [store]);
  return <Time value={store}>{children}</Time>;
}
export function useTimeStore() {
  const t = useContext(Time);
  if (!t) throw new Error('TimeProvider is missing.');
  return t;
}
/** The exact range; changes one whole day at a time. */
export function useTime(): TimeState & { before: Range } {
  const t = useTimeStore();
  const s = useSyncExternalStore(t.watchState, t.getState, t.getState);
  return { ...s, before: compareRange(s.range, s.compare) };
}
/** The gliding view; changes on every frame of a drag. Only charts use it. */
export function useView(): Range {
  const t = useTimeStore();
  return useSyncExternalStore(t.watchView, t.getView, t.getView);
}
/** The range once it stops moving, for questions that need the store. */
export function useSettled<T>(value: T, ms = 220): T {
  const [held, setHeld] = useState(value);
  const key = JSON.stringify(value);
  useEffect(() => {
    const id = setTimeout(() => setHeld(value), ms);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, ms]);
  return held;
}
export const grainOf = (t: Pick<TimeState, 'grain' | 'range'>, chart: Grain | 'auto' = 'auto'): Grain =>
  t.grain !== 'auto' ? t.grain : chart !== 'auto' ? chart : autoGrain(t.range);
