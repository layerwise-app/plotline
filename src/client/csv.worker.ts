import { convertRows, guessColumns, guessDateOrder, parseCsv, type DateOrder, type FieldMap, type Guess, type RowError } from '~/core/csv';
import { cutRows } from '~/core/parts';
import type { RowIn } from '~/core/types';

/** Reads files off the main thread, so a large one never freezes the page. */
export type Parsed = { ok: true; count: number; guesses: Guess[]; preview: string[][]; order: DateOrder } | { ok: false; message: string };
export type Checked = { count: number; bad: number; errors: RowError[] };
export type Ask =
  | { type: 'parse'; file: File; zone: string }
  | { type: 'check'; map: FieldMap; zone: string; order: DateOrder }
  | { type: 'cut' }
  | { type: 'part'; part: number };
/** The checked rows, cut into parts, and a hash that changes with any of them. */
export type Cut = { parts: number; total: number; hash: string };

let records: string[][] = [];
let lines: number[] = [];
let rows: RowIn[] = [];
let ends: number[] = [];

async function run(m: Ask): Promise<Parsed | Checked | Cut | RowIn[]> {
  if (m.type === 'parse') {
    const p = parseCsv(await m.file.text());
    ({ records, lines } = p);
    if (records.length < 2) return { ok: false, message: 'This file has no rows under its header.' };
    if (records[0].length < 2) return { ok: false, message: 'This file has only 1 column. Save it as a CSV with commas, semicolons, or tabs.' };
    const guesses = guessColumns(records, m.zone);
    const date = guesses.findIndex((g) => g.role === 'date');
    return { ok: true, count: records.length - 1, guesses, preview: records.slice(1, 7), order: date < 0 ? 'mdy' : guessDateOrder(records.slice(1, 5000).map((r) => r[date] ?? '')) };
  }
  if (m.type === 'check') {
    const out = convertRows(records, lines, m.map, m.zone, m.order);
    // Sorted by day, so each request touches as few daily summaries as possible.
    rows = out.rows.sort((a, b) => a.day - b.day);
    return { count: rows.length, bad: out.bad, errors: out.errors };
  }
  if (m.type === 'cut') {
    const cut = await cutRows(rows);
    ends = cut.ends;
    return { parts: ends.length, total: rows.length, hash: cut.hash };
  }
  return rows.slice(ends[m.part - 1] ?? 0, ends[m.part]);
}
self.onmessage = async (e: MessageEvent<{ id: number; ask: Ask }>) => {
  try {
    postMessage({ id: e.data.id, value: await run(e.data.ask) });
  } catch (x) {
    postMessage({ id: e.data.id, error: (x as Error).message });
  }
};
