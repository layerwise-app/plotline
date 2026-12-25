import { expect, test } from 'vitest';
import { cut, placeNotes, textWidth } from '~/components/chart/scale';
import { parseDay, type Range } from '~/core/dates';
import type { Note } from '~/core/types';
import { events } from '~/sample/skerry-line';
import { sampleNotes } from '~/sample/workspace';

const D = (s: string) => parseDay(s)!;
const view: Range = { from: D('2026-08-24'), to: D('2026-10-18') };
const note = (from: string, to = from, text = `${from} ${to}`): Note => ({ id: text, from: D(from), to: D(to), text, author: '' });
/** Places notes the way a chart does, on a plot from `left` to `right`. */
const place = (notes: Note[], width: number, peak: number | null = null, v = view) => {
  const [left, right] = [46, 46 + width];
  const px = width / (v.to - v.from + 1);
  return placeNotes(notes, v, (d) => left + (d - v.from + 0.5) * px, left, right, true, peak);
};
const texts = (pins: ReturnType<typeof place>) => pins.map((p) => p.note.text);

test('a note shows only when 1 of its days is in the range, at both edges', () => {
  const before = note('2026-08-21', '2026-08-23');
  const first = note('2026-08-22', '2026-08-24');
  const last = note('2026-10-18', '2026-10-20');
  const after = note('2026-10-19');
  // Widths that round differently must agree.
  for (const width of [97, 310, 331, 1186]) expect(texts(place([before, first, last, after], width))).toEqual([first.text, last.text]);
  const [a, b] = place([first, last], 560);
  expect([a.a, a.b]).toEqual([46, 56]);
  expect([b.a, b.b]).toEqual([596, 606]);
});

test('a note leaves as soon as the gliding view passes its last day', () => {
  const n = note('2026-08-21', '2026-08-23');
  const at = (by: number) => place([n], 310, null, { from: view.from + by, to: view.to + by });
  expect(at(-0.5)).toHaveLength(1);
  expect(at(0)).toHaveLength(0);
  expect(at(0.5)).toHaveLength(0);
});

test('the festival note has the festival’s dates and stays off a chart that starts on August 24', () => {
  const notes = sampleNotes.map((n, i) => ({ ...n, id: `${i}`, author: '' }));
  const lights = notes.find((n) => n.text === events.festival.note)!;
  expect([lights.from, lights.to]).toEqual([D(events.festival.from), D(events.festival.to)]);
  expect(texts(place(notes, 310))).toEqual([events.storm.note]);
});

test('the note nearest the largest change gets the words, then the newest', () => {
  const a = note('2026-09-20', '2026-09-20', 'A long note about a price change');
  const b = note('2026-09-28', '2026-09-28', 'A long note about a new timetable');
  const c = note('2026-10-06', '2026-10-06', 'A long note about a storm at sea');
  const named = (peak: number | null) => place([a, b, c], 310, peak).filter((p) => p.text).map((p) => p.note.text);
  expect(named(null)).toEqual([c.text]);
  expect(named(D('2026-09-21'))).toEqual([a.text]);
  expect(place([a, b, c], 310)).toHaveLength(3);
  expect(place([a, b, c], 1400).every((p) => p.text === p.note.text)).toBe(true);
});

test('words never overlap or leave the chart, and a long first note is shortened', () => {
  const long = note('2026-10-13', '2026-10-15', 'Storm Maren closed the harbor for 3 days and 11 sailings were canceled');
  const [p] = place([long], 200);
  expect(p.text).toBe(cut(long.text, 194));
  expect(p.tx).toBeGreaterThanOrEqual(46);
  expect(p.tx + textWidth(p.text)).toBeLessThanOrEqual(246);
});
