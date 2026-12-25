import { config } from '~/config';
import { dayInZone, parseDay, toDay, type Day } from './dates';
import type { ColumnKind, RowIn } from './types';

/** RFC 4180, with commas, semicolons, or tabs. Keeps each record's line. */
export function parseCsv(text: string): { records: string[][]; lines: number[]; delimiter: string } {
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const head = text.slice(0, text.indexOf('\n') + 1 || text.length);
  const delimiter = [',', ';', '\t'].reduce((a, b) => (head.split(b).length > head.split(a).length ? b : a));
  const records: string[][] = [];
  const lines: number[] = [];
  let row: string[] = [];
  let line = 1;
  let start = 1;
  let i = 0;
  const n = text.length;
  const endRow = () => {
    if (row.length > 1 || row[0].trim() !== '') {
      records.push(row);
      lines.push(start);
    }
    row = [];
  };
  while (i <= n) {
    let cell = '';
    if (text[i] === '"') {
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        const end = q === -1 ? n : q;
        const piece = text.slice(i, end);
        cell += piece;
        for (let k = 0; k < piece.length; k++) if (piece[k] === '\n') line++;
        i = end + 1;
        if (text[i] !== '"' || q === -1) break;
        cell += '"';
        i++;
      }
      while (i < n && text[i] !== delimiter && text[i] !== '\n') {
        if (text[i] !== '\r') cell += text[i];
        i++;
      }
    } else {
      let e = i;
      while (e < n && text[e] !== delimiter && text[e] !== '\n') e++;
      cell = text.slice(i, e);
      if (text[e] !== delimiter && cell.endsWith('\r')) cell = cell.slice(0, -1);
      i = e;
    }
    row.push(cell);
    if (i >= n) {
      endRow();
      break;
    }
    if (text[i] === '\n') {
      endRow();
      line++;
      start = line;
      i++;
      if (i >= n) break;
    } else i++;
  }
  return { records, lines, delimiter };
}

const months = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
export type DateOrder = 'mdy' | 'dmy';
export type Stamp = { day: Day; hour: number | null; at: number | null };

const real = (y: number, m: number, d: number): Day | null =>
  m >= 1 && m <= 12 && d >= 1 && y >= 1970 && y <= 2200 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate()
    ? toDay(y, m, d)
    : null;

/**
 * Reads a date. A plain date or a time without an offset keeps its calendar
 * day. A time with an offset is an instant, so the zone decides its day.
 */
export function readStamp(raw: string, zone: string, order: DateOrder = 'mdy'): Stamp | null {
  const s = raw.trim();
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?)?$/i.exec(s);
  if (m) {
    const day = real(+m[1], +m[2], +m[3]);
    if (day === null) return null;
    if (m[4] === undefined) return { day, hour: null, at: null };
    if (+m[4] > 23 || +m[5] > 59) return null;
    if (!m[7]) return { day, hour: +m[4], at: null };
    const off = /^z$/i.test(m[7]) ? 0 : (m[7][0] === '-' ? -1 : 1) * (+m[7].slice(1, 3) * 60 + +m[7].slice(-2));
    const at = day * 86_400_000 + (+m[4] * 60 + +m[5] - off) * 60_000 + +(m[6] ?? 0) * 1000;
    return { ...dayInZone(at, zone), at };
  }
  m = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4}|\d{2})$/.exec(s);
  if (m) {
    const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
    const day = order === 'mdy' ? real(y, +m[1], +m[2]) : real(y, +m[2], +m[1]);
    return day === null ? null : { day, hour: null, at: null };
  }
  m = /^([a-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})$/i.exec(s);
  if (m) {
    const day = real(+m[3], months.indexOf(m[1].toLowerCase()) + 1, +m[2]);
    return day === null ? null : { day, hour: null, at: null };
  }
  return null;
}

const NUMBER = /^[$€£]?(?:\d{1,3}(?:,\d{3})+|\d+)?(?:\.(\d+))?$/;
/** Splits a number into digits without going through floating point. */
export function readNumber(raw: string, scale: number): { value: number } | { problem: string } {
  let s = raw.trim().replace('−', '-').replace(/\s/g, '');
  let sign = 1;
  if (/^\(.*\)$/.test(s)) {
    sign = -1;
    s = s.slice(1, -1);
  }
  if (/^[+-]/.test(s)) {
    if (s[0] === '-') sign = -sign;
    s = s.slice(1);
  }
  const m = NUMBER.exec(s);
  if (!m || !/\d/.test(s)) return { problem: 'is not a number' };
  const frac = (m[1] ?? '').replace(/0+$/, '');
  if (frac.length > scale)
    return { problem: scale ? `has more than ${scale} decimal places` : 'is not a whole number' };
  const whole = s.replace(/[$€£,]/g, '').split('.')[0] || '0';
  const value = Number(whole + frac.padEnd(scale, '0'));
  if (!Number.isSafeInteger(value) || value > config.largestStoredNumber) return { problem: 'is too large' };
  return { value: value === 0 ? 0 : sign * value };
}

export type Guess = { name: string; role: 'date' | 'skip' | ColumnKind; scale: number; sample: string[] };

const moneyName = /revenue|price|refund|amount|cost|fee|sales|paid|spend|income|total/i;

export function guessDateOrder(values: string[]): DateOrder {
  for (const v of values) {
    const m = /^(\d{1,2})[/.](\d{1,2})[/.]\d{2,4}$/.exec(v.trim());
    if (m && +m[1] > 12) return 'dmy';
    if (m && +m[2] > 12) return 'mdy';
  }
  return 'mdy';
}

export function guessColumns(records: string[][], zone: string): Guess[] {
  const body = records.slice(1, 2001);
  let dated = false;
  return records[0].map((name, i) => {
    const values = body.map((r) => (r[i] ?? '').trim()).filter(Boolean);
    const sample = values.slice(0, 3);
    const base = { name: name.trim() || `Column ${i + 1}`, scale: 0, sample };
    if (!values.length) return { ...base, role: 'skip' as const };
    const order = guessDateOrder(values);
    const share = (f: (v: string) => boolean) => values.filter(f).length / values.length;
    if (!dated && share((v) => readStamp(v, zone, order) !== null) >= 0.8) {
      dated = true;
      return { ...base, role: 'date' as const };
    }
    // Codes such as 00417 are names, not amounts.
    if (share((v) => 'value' in readNumber(v, 6)) >= 0.8 && share((v) => /^0\d/.test(v)) < 0.2 && !/(^|\W|_)(id|key|code|zip|phone)$/i.test(name.trim())) {
      const scale = Math.min(4, Math.max(...values.map((v) => (/\.(\d+)\)?$/.exec(v)?.[1] ?? '').replace(/0+$/, '').length)));
      const dots = values.some((v) => v.includes('.'));
      if (values.some((v) => /[$€£]/.test(v)) || (moneyName.test(name) && dots && scale <= 2)) return { ...base, role: 'money' as const, scale: 2 };
      return scale || dots ? { ...base, role: 'decimal' as const, scale: scale || 1 } : { ...base, role: 'number' as const };
    }
    return { ...base, role: 'category' as const };
  });
}

export type FieldMap = {
  date: number;
  /** CSV column for each category slot and number slot, or -1. */
  c: number[];
  n: { index: number; scale: number }[];
  key: number | null; // category slot index
};
export type RowError = { line: number; column: string; value: string; problem: string };

export function convertRows(
  records: string[][],
  lines: number[],
  map: FieldMap,
  zone: string,
  order: DateOrder
): { rows: RowIn[]; errors: RowError[]; bad: number } {
  const head = records[0];
  const rows: RowIn[] = [];
  const errors: RowError[] = [];
  let bad = 0;
  const seen = new Set<string>();
  for (let r = 1; r < records.length; r++) {
    const rec = records[r];
    const found: RowError[] = [];
    const fail = (i: number, problem: string) =>
      found.push({ line: lines[r], column: head[i] ?? '', value: (rec[i] ?? '').slice(0, 60), problem });
    if (rec.length > head.length) fail(head.length, `has ${rec.length} cells, but the header has ${head.length}`);
    const stamp = readStamp(rec[map.date] ?? '', zone, order);
    if (!stamp) fail(map.date, (rec[map.date] ?? '').trim() ? 'is not a date Plotline can read' : 'is empty');
    const c = map.c.map((i) => {
      const v = i < 0 ? '' : (rec[i] ?? '').trim();
      if (v.length > config.categoryLength) fail(i, `is longer than ${config.categoryLength} characters`);
      return v;
    });
    const n = map.n.map(({ index, scale }) => {
      const v = index < 0 ? '' : (rec[index] ?? '').trim();
      if (!v) return null;
      const out = readNumber(v, scale);
      if ('problem' in out) {
        fail(index, out.problem);
        return null;
      }
      return out.value;
    });
    if (map.key !== null) {
      const key = c[map.key];
      if (!key) fail(map.c[map.key], 'is empty, but it is the key');
      else if (seen.has(key)) fail(map.c[map.key], 'appears more than once in this file');
      else if (!found.length) seen.add(key);
    }
    if (found.length) {
      bad++;
      if (errors.length < 500) errors.push(...found);
    } else rows.push({ ...stamp!, c, n });
  }
  return { rows, errors, bad };
}

/** Spreadsheets run text that starts like a formula. A quote stops that. */
export function safeCell(value: string | number | null): string {
  if (value === null) return '';
  if (typeof value === 'number') return String(value);
  let s = value;
  if (/^[\s]*[=+\-@\t\r|%]/.test(s)) s = `'${s}`;
  return /[",\n\r;\t]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}
export const toCsv = (rows: (string | number | null)[][]) => rows.map((r) => r.map(safeCell).join(',')).join('\r\n') + '\r\n';

/** Stored integer to a plain decimal string, without floating point. */
export function plainNumber(v: number, scale: number): string {
  const s = String(Math.abs(v)).padStart(scale + 1, '0');
  const body = scale ? `${s.slice(0, -scale)}.${s.slice(-scale)}` : s;
  return v < 0 ? `-${body}` : body;
}

export { parseDay };
