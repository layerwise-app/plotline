import type { OpInput, OpName, OpOutput } from '~/server/ops';
import type { TableDef, WorkspaceMeta } from '~/core/types';
import { sampleTables, type SampleKey } from '~/sample/generate';
import data from '~/sample/landing.json';
import type { Landing } from '~/sample/landing';
import { company } from '~/sample/skerry-line';
import { chartFrom, sampleDashboards, sampleMetrics, sampleNotes, samplePartialDay } from '~/sample/workspace';
import { askMeasure, type Ask, type Reply, type Store } from './ask';
import type { LocalStore } from './local';

export const landing = data as unknown as Landing;

/** The sample's workspace without its rows, so the page can draw at once. */
export const landingMeta: WorkspaceMeta = {
  id: 'try', name: company.name, timeZone: company.timeZone, weekStart: company.weekStart, role: 'viewer',
  tables: landing.tables.map((t): TableDef => {
    const s = sampleTables[t.id as SampleKey];
    return { ...t, name: s.name, dateName: s.dateName, columns: s.columns, keyColumn: null, partialDay: samplePartialDay };
  }),
  metrics: sampleMetrics.map((m, i) => ({ ...m.build((t) => t, (k) => k), id: m.key, position: i })),
  dashboards: sampleDashboards.map((d, i) => ({ id: d.key, name: d.name, about: d.about, position: i, charts: d.charts.map((c, k) => chartFrom(c, `${d.key}-${k + 1}`, (x) => x)) })),
  notes: sampleNotes.map((n, i) => ({ ...n, id: `note-${i + 1}`, author: company.name })),
  unfinished: []
};

let engine: Promise<LocalStore> | null = null;
/** The same engine try mode uses, on a fresh copy of the sample. */
export const loadEngine = () => (engine ??= import('./local').then(({ LocalStore, memoryShelf }) => LocalStore.open(memoryShelf())));

/** Answers the first chart from the page itself and the rest from the engine. */
export class LandingStore implements Store {
  mode = 'try' as const;
  async call<K extends OpName>(op: K, input: OpInput<K>): Promise<OpOutput<K>> {
    return (await loadEngine()).call(op, input);
  }
  async ask(a: Ask): Promise<Reply> {
    if (a.q === 'daily' && a.metricId === 'revenue' && !a.split && !a.filters.length) return { measure: askMeasure(landingMeta, a), top: landing.revenue, bottom: null };
    return (await loadEngine()).ask(a);
  }
}
