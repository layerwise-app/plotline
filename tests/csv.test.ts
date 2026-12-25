import { expect, test } from 'vitest';
import { convertRows, guessColumns, parseCsv, plainNumber, readNumber, readStamp, safeCell, toCsv, type FieldMap } from '~/core/csv';
import { isoDay } from '~/core/dates';

const map: FieldMap = { date: 0, c: [1], n: [{ index: 2, scale: 2 }], key: null };

test('reads quotes, line breaks in cells, and other delimiters', () => {
  const p = parseCsv('\ufeffDay,Note,Amount\r\n2026-05-14,"Says ""hi"", twice\nthen leaves",5\r\n\r\n2026-05-15,plain,6');
  expect(p.records).toEqual([['Day', 'Note', 'Amount'], ['2026-05-14', 'Says "hi", twice\nthen leaves', '5'], ['2026-05-15', 'plain', '6']]);
  expect(p.lines).toEqual([1, 2, 5]);
  expect(parseCsv('a;b\n1;2').records[1]).toEqual(['1', '2']);
});

test('names every problem with its line, column, and value', () => {
  const p = parseCsv('Day,City,Amount\n2026-02-30,Orra,5\n2026-05-14,Hest,12.345\n2026-05-14,Selk,abc\n,Orra,1\n2026-05-15,Orra,"1,250.50"\n2026-05-15,Orra,1,9');
  const out = convertRows(p.records, p.lines, map, 'UTC', 'mdy');
  expect(out.errors.map((e) => [e.line, e.column, e.value, e.problem])).toEqual([
    [2, 'Day', '2026-02-30', 'is not a date Plotline can read'],
    [3, 'Amount', '12.345', 'has more than 2 decimal places'],
    [4, 'Amount', 'abc', 'is not a number'],
    [5, 'Day', '', 'is empty'],
    [7, '', '9', 'has 4 cells, but the header has 3']
  ]);
  expect(out.bad).toBe(5);
  expect(out.rows).toEqual([{ day: out.rows[0].day, hour: null, at: null, c: ['Orra'], n: [125050] }]);
});

test('a key has to be there, once', () => {
  const p = parseCsv('Day,Id,Amount\n2026-05-14,a,1\n2026-05-14,a,2\n2026-05-14,,3');
  const out = convertRows(p.records, p.lines, { ...map, key: 0 }, 'UTC', 'mdy');
  expect(out.errors.map((e) => e.problem)).toEqual(['appears more than once in this file', 'is empty, but it is the key']);
});

test('money never passes through floating point', () => {
  expect(readNumber('$1,234.10', 2)).toEqual({ value: 123410 });
  expect(readNumber('(0.29)', 2)).toEqual({ value: -29 });
  expect(readNumber('1.005', 3)).toEqual({ value: 1005 });
  expect(readNumber('99999999999', 2)).toEqual({ problem: 'is too large' });
  expect(plainNumber(-29, 2)).toBe('-0.29');
  expect(plainNumber(123410, 2)).toBe('1234.10');
});

test('dates with an offset use the workspace’s zone; others keep their day', () => {
  expect(isoDay(readStamp('2026-05-14T23:30:00-04:00', 'UTC')!.day)).toBe('2026-05-15');
  expect(isoDay(readStamp('2026-05-14 23:30', 'Asia/Tokyo')!.day)).toBe('2026-05-14');
  expect(isoDay(readStamp('5/14/2026', 'UTC')!.day)).toBe('2026-05-14');
  expect(isoDay(readStamp('14/5/2026', 'UTC', 'dmy')!.day)).toBe('2026-05-14');
  expect(isoDay(readStamp('May 14, 2026', 'UTC')!.day)).toBe('2026-05-14');
  expect(readStamp('2026-13-01', 'UTC')).toBeNull();
});

test('guesses column types', () => {
  const { records } = parseCsv('Date,Order ID,City,Revenue,Weight,Items,Zip\n2026-05-14,1001,Orra,$12.50,1.25,3,00417\n2026-05-15,1002,Hest,$9.00,2.5,1,00418');
  expect(guessColumns(records, 'UTC').map((g) => [g.role, g.scale])).toEqual([
    ['date', 0], ['category', 0], ['category', 0], ['money', 2], ['decimal', 2], ['number', 0], ['category', 0]
  ]);
});

test('exports can’t start a formula in a spreadsheet', () => {
  for (const bad of ['=1+1', '+1', '-2+3', '@SUM(A1)', '\t=1', '\r=1', ' =1', '|cmd', '%x']) expect(safeCell(bad).replace(/^"/, '')[0]).toBe("'");
  expect(safeCell(-5)).toBe('-5');
  expect(toCsv([['Route', 'Change'], ['=HYPERLINK("x")', -12.5]])).toBe('Route,Change\r\n"\'=HYPERLINK(""x"")",-12.5\r\n');
});
