import { expect, test } from 'vitest';
import { buildLanding } from '~/sample/landing';
import saved from '~/sample/landing.json';

test('the landing page numbers match the sample; run `pnpm sample` if this fails', async () => {
  expect(JSON.parse(JSON.stringify(await buildLanding()))).toEqual(saved);
});
