import { expect, test } from 'vitest';
import { pageSearch, readCompare, writeCompare } from '~/client/search';
import type { Compare } from '~/core/dates';

test('a link keeps the comparison, whichever one the page opens with', () => {
  const all: Compare[] = [{ kind: 'previous' }, { kind: 'year' }, { kind: 'range', from: 20000, to: 20006 }];
  for (const usual of ['previous', 'year'] as const) {
    expect(readCompare(undefined, usual)).toEqual({ kind: usual });
    for (const c of all) expect(readCompare(pageSearch.parse({ vs: writeCompare(c, usual) }).vs, usual)).toEqual(c);
  }
});
