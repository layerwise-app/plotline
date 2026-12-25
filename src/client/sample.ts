import { config } from '~/config';
import type { WorkspaceMeta } from '~/core/types';
import { company } from '~/sample/skerry-line';
import type { SampleKey } from '~/sample/generate';
import type { Store } from './ask';

/** Loads the sample through the same actions a person's own upload uses. */
export async function loadSample(store: Store, meta: WorkspaceMeta, progress: (p: number) => void) {
  const [{ generateSample, sampleTables }, { chartFrom, sampleDashboards, sampleMetrics, sampleNotes, samplePartialDay }] = await Promise.all([import('~/sample/generate'), import('~/sample/workspace')]);
  const rows = generateSample();
  const all = Object.values(rows).reduce((a, l) => a + l.length, 0);
  let sent = 0;
  const tableIds = {} as Record<SampleKey, string>;
  for (const key of Object.keys(sampleTables) as SampleKey[]) {
    const t = sampleTables[key];
    const { id } = await store.call('table.save', { ...t, keyColumn: null, partialDay: samplePartialDay });
    tableIds[key] = id;
    const imp = await store.call('import.start', { tableId: id, mode: 'add', source: 'sample', fileName: `${company.name} sample`, mapped: t.columns.map((c) => c.id), skipped: 0 });
    for (let i = 0; i < rows[key].length; i += config.rowsPerRequest) {
      const part = rows[key].slice(i, i + config.rowsPerRequest);
      await store.call('import.rows', { id: imp.id, rows: part });
      sent += part.length;
      progress((sent / all) * 0.9);
    }
    await store.call('import.commit', { id: imp.id });
  }
  const ids: Record<string, string> = {};
  const m = (k: string) => ids[k];
  for (const s of sampleMetrics) ids[s.key] = (await store.call('metric.save', s.build((k) => tableIds[k], m))).id;
  const names = new Set(meta.dashboards.map((d) => d.name));
  for (const d of sampleDashboards.filter((x) => !names.has(x.name))) await store.call('dashboard.save', { name: d.name, about: d.about, charts: d.charts.map((c, i) => chartFrom(c, `new-${i}`, m)) });
  for (const n of sampleNotes) await store.call('note.save', n);
  progress(1);
}
