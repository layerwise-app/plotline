// Writes src/sample/landing.json, the numbers the landing page shows first.
// Run it with `pnpm sample` after editing src/sample/skerry-line.ts.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { runnerImport } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const { module } = await runnerImport(`${root}/src/sample/landing.ts`, {
  root,
  configFile: false,
  logLevel: 'error',
  resolve: { alias: { '~': `${root}/src` } }
});
const landing = await module.buildLanding();
writeFileSync(`${root}/src/sample/landing.json`, `${JSON.stringify(landing)}\n`);
console.log(`Wrote src/sample/landing.json: ${landing.tables.map((t) => `${t.rows} rows in ${t.id}`).join(', ')}.`);
for (const p of landing.plates) console.log(`- ${p.title}: ${p.words}`);
