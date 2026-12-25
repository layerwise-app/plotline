/**
 * Days are integers: the number of days since January 1, 1970 on the calendar.
 * A day has no time zone, so arithmetic never crosses a clock change. Only
 * `dayInZone` turns an instant into a day, using the workspace's time zone.
 */
export type Day = number;
export type Range = { from: Day; to: Day }; // both ends included
export type Compare =
  | { kind: 'previous' }
  | { kind: 'year' }
  | { kind: 'range'; from: Day; to: Day };
export type Grain = 'day' | 'week' | 'month';

const MS = 86_400_000;

export const toDay = (y: number, m: number, d: number): Day =>
  Math.floor(Date.UTC(y, m - 1, d) / MS);

export function parseDay(iso: string): Day | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) return null;
  const day = toDay(+m[1], +m[2], +m[3]);
  return isoDay(day) === iso ? day : null;
}

export const isoDay = (day: Day): string =>
  new Date(day * MS).toISOString().slice(0, 10);

/** 0 is Sunday. January 1, 1970 was a Thursday. */
export const weekday = (day: Day): number => (((day + 4) % 7) + 7) % 7;

export const weekStartOf = (day: Day, weekStart: number): Day =>
  day - ((weekday(day) - weekStart + 7) % 7);

export function ymd(day: Day) {
  const d = new Date(day * MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate() };
}

export const monthStartOf = (day: Day): Day => {
  const { y, m } = ymd(day);
  return toDay(y, m, 1);
};
export const nextMonth = (day: Day): Day => {
  const { y, m } = ymd(day);
  return m === 12 ? toDay(y + 1, 1, 1) : toDay(y, m + 1, 1);
};

const zoneFormats = new Map<string, Intl.DateTimeFormat>();
function zoneFormat(zone: string) {
  let f = zoneFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit'
    });
    zoneFormats.set(zone, f);
  }
  return f;
}

/** The calendar day and hour of an instant in a time zone. */
export function dayInZone(ms: number, zone: string): { day: Day; hour: number } {
  const p: Record<string, number> = {};
  for (const part of zoneFormat(zone).formatToParts(ms))
    if (part.type !== 'literal') p[part.type] = Number(part.value);
  return { day: toDay(p.year, p.month, p.day), hour: p.hour };
}

export function isTimeZone(zone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

export const rangeLength = (r: Range) => r.to - r.from + 1;

/**
 * How far back the comparison starts. Under a week, the previous period is the
 * same weekdays one week earlier; a year is 52 weeks, so weekdays match.
 */
export function compareShift(range: Range, compare: Compare): number {
  if (compare.kind === 'year') return 364;
  if (compare.kind === 'range') return range.from - compare.from;
  return Math.max(7, rangeLength(range));
}

export function compareRange(range: Range, compare: Compare): Range {
  if (compare.kind === 'range') return { from: compare.from, to: compare.to };
  const s = compareShift(range, compare);
  return { from: range.from - s, to: range.to - s };
}

export function binStart(day: Day, grain: Grain, weekStart: number): Day {
  if (grain === 'day') return day;
  return grain === 'week' ? weekStartOf(day, weekStart) : monthStartOf(day);
}
export function binNext(start: Day, grain: Grain): Day {
  return grain === 'day' ? start + 1 : grain === 'week' ? start + 7 : nextMonth(start);
}

/** Bins that cover a range, clipped to it. `whole` is false for a cut bin. */
export function bins(range: Range, grain: Grain, weekStart: number) {
  const out: { from: Day; to: Day; whole: boolean }[] = [];
  for (let s = binStart(range.from, grain, weekStart); s <= range.to; ) {
    const n = binNext(s, grain);
    const from = Math.max(s, range.from);
    const to = Math.min(n - 1, range.to);
    out.push({ from, to, whole: from === s && to === n - 1 });
    s = n;
  }
  return out;
}

export const autoGrain = (r: Range): Grain =>
  rangeLength(r) <= 126 ? 'day' : rangeLength(r) <= 800 ? 'week' : 'month';

const fmt = (o: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...o });
const F = {
  long: fmt({ month: 'long', day: 'numeric', year: 'numeric' }),
  medium: fmt({ month: 'short', day: 'numeric', year: 'numeric' }),
  short: fmt({ month: 'short', day: 'numeric' }),
  week: fmt({ weekday: 'short', month: 'short', day: 'numeric' }),
  month: fmt({ month: 'short' }),
  monthYear: fmt({ month: 'long', year: 'numeric' })
};
export const showDay = (day: Day, style: keyof typeof F = 'medium') =>
  F[style].format(day * MS);

export function showRange(r: Range): string {
  if (r.from === r.to) return showDay(r.from);
  const a = ymd(r.from);
  const b = ymd(r.to);
  if (a.y !== b.y) return `${showDay(r.from)} – ${showDay(r.to)}`;
  if (a.m !== b.m) return `${showDay(r.from, 'short')} – ${showDay(r.to)}`;
  return `${showDay(r.from, 'short')}–${b.d}, ${b.y}`;
}

export const weekdayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** Minutes a zone is ahead of UTC at an instant. */
export function zoneOffset(ms: number, zone: string): number {
  const p: Record<string, number> = {};
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric'
  });
  for (const part of f.formatToParts(ms)) if (part.type !== 'literal') p[part.type] = Number(part.value);
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - Math.floor(ms / 60_000) * 60_000) / 60_000);
}

/** Stretches of time with one offset, so instants can be moved in bulk. */
export function zoneSegments(from: number, to: number, zone: string) {
  const out: { from: number; to: number; offset: number }[] = [];
  let start = from;
  let offset = zoneOffset(from, zone);
  const step = 7 * MS;
  for (let t = from; t <= to; t += step) {
    const next = Math.min(t + step, to + 1);
    const o = zoneOffset(next, zone);
    if (o === offset) continue;
    let a = t;
    let b = next;
    while (b - a > 1000) {
      const mid = Math.floor((a + b) / 2);
      if (zoneOffset(mid, zone) === offset) a = mid;
      else b = mid;
    }
    const edge = Math.floor(b / 1000) * 1000;
    out.push({ from: start, to: edge, offset });
    start = edge;
    offset = o;
  }
  out.push({ from: start, to: to + 1, offset });
  return out;
}
