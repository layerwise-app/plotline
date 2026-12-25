import { config } from '~/config';
import { dayInZone } from '~/core/dates';
import { basesOf } from '~/core/metrics';
import type { Dashboard, ImportRecord, Metric, Note, Query, RowIn, TableDef, WorkspaceMeta } from '~/core/types';
import { generateSample, sampleTables, sampleVersion, type SampleKey } from '~/sample/generate';
import { company } from '~/sample/skerry-line';
import { chartFrom, sampleDashboards, sampleMetrics, sampleNotes, samplePartialDay } from '~/sample/workspace';
import type { OpInput, OpName, OpOutput } from '~/server/ops';
import { AppError, askMeasure, askQueries, type Ask, type Reply, type Store } from './ask';
import * as engine from './engine';

/**
 * Try mode: the whole workspace lives in this browser. Nothing here calls the
 * server. Edits are kept in IndexedDB until someone presses Reset.
 */
type LocalImport = ImportRecord & { mapped: string[] };
type Doc = {
  version: string;
  name: string;
  timeZone: string;
  weekStart: number;
  tables: TableDef[];
  metrics: Metric[];
  dashboards: Dashboard[];
  notes: Note[];
  imports: LocalImport[];
};
type Saved = { doc: Doc; data: Record<string, engine.Columns> };

/** Where a workspace is kept between visits. Tests use memory. */
export interface Shelf {
  load(): Promise<Saved | null>;
  saveDoc(doc: Doc): Promise<void>;
  saveTable(id: string, data: engine.Columns | null): Promise<void>;
  clear(): Promise<void>;
}

export const memoryShelf = (): Shelf => {
  let doc: Doc | null = null;
  const data: Record<string, engine.Columns> = {};
  return {
    load: async () => (doc ? { doc: structuredClone(doc), data: { ...data } } : null),
    saveDoc: async (d) => void (doc = structuredClone(d)),
    saveTable: async (id, d) => {
      if (d) data[id] = d;
      else delete data[id];
    },
    clear: async () => {
      doc = null;
      for (const k of Object.keys(data)) delete data[k];
    }
  };
};

export function browserShelf(): Shelf {
  const open = () =>
    new Promise<IDBDatabase>((ok, no) => {
      const r = indexedDB.open('plotline-try', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  let dbp: Promise<IDBDatabase> | null = null;
  const run = async <T,>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const db = await (dbp ??= open());
    return new Promise<T>((ok, no) => {
      const r = f(db.transaction('kv', mode).objectStore('kv'));
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
  };
  // Private windows can refuse storage; the session then works from memory.
  const quiet = async (p: Promise<unknown>) => void (await p.catch(() => {}));
  return {
    async load() {
      try {
        const doc = await run<Doc | undefined>('readonly', (s) => s.get('doc'));
        if (!doc) return null;
        const data: Saved['data'] = {};
        for (const t of doc.tables) {
          const d = await run<engine.Columns | undefined>('readonly', (s) => s.get(`t:${t.id}`));
          if (!d) return null;
          data[t.id] = d;
        }
        return { doc, data };
      } catch {
        return null;
      }
    },
    saveDoc: (doc) => quiet(run('readwrite', (s) => s.put(doc, 'doc'))),
    saveTable: (id, d) => quiet(run<unknown>('readwrite', (s) => (d ? s.put(d, `t:${id}`) : s.delete(`t:${id}`)) as IDBRequest<unknown>)),
    clear: () => quiet(run('readwrite', (s) => s.clear()))
  };
}

const you = 'You';
const makeId = () => Math.random().toString(36).slice(2, 12).padEnd(10, '0');
export function freshWorkspace(rows = generateSample()): Saved {
  const at = Date.now();
  const data: Saved['data'] = {};
  const tables: TableDef[] = [];
  const imports: LocalImport[] = [];
  for (const key of Object.keys(sampleTables) as SampleKey[]) {
    const t = sampleTables[key];
    const importId = `sample-${key}`;
    data[key] = engine.append(engine.emptyColumns(t.columns.filter((c) => c.kind === 'category').length, t.columns.filter((c) => c.kind !== 'category').length), rows[key], importId);
    const s = engine.span(data[key]);
    tables.push({ id: key, name: t.name, dateName: t.dateName, columns: t.columns, keyColumn: null, partialDay: samplePartialDay, rows: s.rows, firstDay: s.first, lastDay: s.last, hasHours: s.hours });
    imports.push({
      id: importId, tableId: key, tableName: t.name, mode: 'add', source: 'sample', fileName: `${company.name} sample`, status: 'done',
      added: s.rows, removed: 0, skipped: 0, by: 'Plotline', at, mapped: []
    });
  }
  return {
    data,
    doc: {
      version: sampleVersion(rows), name: company.name, timeZone: company.timeZone, weekStart: company.weekStart, tables, imports,
      metrics: sampleMetrics.map((m, i) => ({ ...m.build((t) => t, (k) => k), id: m.key, position: i })),
      dashboards: sampleDashboards.map((d, i) => ({
        id: d.key, name: d.name, about: d.about, position: i, charts: d.charts.map((c, k) => chartFrom(c, `${d.key}-${k + 1}`, (x) => x))
      })),
      notes: sampleNotes.map((n, i) => ({ ...n, id: `note-${i + 1}`, author: company.name }))
    }
  };
}

const needsAccount = 'Try mode stays in this browser. Create an account to do this.';

export class LocalStore implements Store {
  mode = 'try' as const;
  private drafts = new Map<string, TableDef>();
  private constructor(private shelf: Shelf, private doc: Doc, private data: Saved['data']) {}

  static async open(shelf: Shelf = browserShelf()): Promise<LocalStore> {
    const fresh = freshWorkspace();
    const saved = await shelf.load();
    if (saved && saved.doc.version === fresh.doc.version) return new LocalStore(shelf, saved.doc, saved.data);
    const store = new LocalStore(shelf, fresh.doc, fresh.data);
    await store.keep(Object.keys(fresh.data));
    return store;
  }
  async reset() {
    await this.shelf.clear();
    const fresh = freshWorkspace();
    this.doc = fresh.doc;
    this.data = fresh.data;
    await this.keep(Object.keys(fresh.data));
  }
  private async keep(tables: string[] = []) {
    for (const id of tables) await this.shelf.saveTable(id, this.data[id] ?? null);
    await this.shelf.saveDoc(this.doc);
  }
  private table(id: string): TableDef {
    const t = this.doc.tables.find((x) => x.id === id) ?? this.drafts.get(id);
    if (!t) throw new AppError('This table no longer exists.', 404);
    return t;
  }
  private measureTable(id: string) {
    const s = engine.span(this.data[id]);
    Object.assign(this.table(id), { rows: s.rows, firstDay: s.first, lastDay: s.last, hasHours: s.hours });
  }
  meta(): WorkspaceMeta {
    const { name, timeZone, weekStart, tables, metrics, dashboards, notes } = this.doc;
    return structuredClone({ id: 'try', name, timeZone, weekStart, role: 'owner' as const, tables, metrics, dashboards, notes, unfinished: [] });
  }
  query(queries: Query[]) {
    return queries.map((q) => engine.answer(this.table(q.part.tableId), this.data[q.part.tableId], q));
  }
  async ask(a: Ask): Promise<Reply> {
    const m = askMeasure({ ...this.doc, id: 'try', role: 'owner', unfinished: [] }, a);
    const [top, bottom] = this.query(askQueries(m, a));
    return { measure: m, top, bottom: bottom ?? null };
  }

  async call<K extends OpName>(op: K, input: OpInput<K>): Promise<OpOutput<K>> {
    const run = this.actions[op] as ((i: any) => Promise<unknown>) | undefined;
    if (!run) throw new AppError(needsAccount, 403);
    return (await run(structuredClone(input ?? {}))) as OpOutput<K>;
  }

  private save<T extends { id: string }>(list: T[], item: Partial<T> & { id?: string }, make: () => Omit<T, 'id'>): string {
    const old = list.find((x) => x.id === item.id);
    if (old) {
      Object.assign(old, item);
      return old.id;
    }
    const id = makeId();
    list.push({ ...make(), id } as T);
    return id;
  }
  private rowsHeld = (except?: string) => this.doc.tables.reduce((a, t) => a + (t.id === except ? 0 : t.rows), 0);

  private actions: { [K in OpName]?: (i: any) => Promise<unknown> } = {
    'workspace.get': async () => this.meta(),
    'workspace.update': async (i: OpInput<'workspace.update'>) => {
      const moved = i.timeZone !== this.doc.timeZone;
      Object.assign(this.doc, i);
      if (moved)
        for (const t of this.doc.tables) {
          const d = this.data[t.id];
          for (let k = 0; k < d.count; k++)
            if (!Number.isNaN(d.at[k])) {
              const x = dayInZone(d.at[k], i.timeZone);
              d.day[k] = x.day;
              d.hour[k] = x.hour;
            }
          this.measureTable(t.id);
        }
      await this.keep(moved ? this.doc.tables.map((t) => t.id) : []);
    },
    'table.save': async (i: OpInput<'table.save'>) => {
      const c = i.columns.filter((x) => x.kind === 'category').length;
      if (c > config.categoriesPerTable || i.columns.length - c > config.numbersPerTable)
        throw new AppError(`A table holds up to ${config.categoriesPerTable} categories and ${config.numbersPerTable} numbers.`);
      if (new Set(i.columns.map((x) => x.name.toLowerCase())).size !== i.columns.length) throw new AppError('Give each column its own name.');
      if (!i.id && this.doc.tables.length >= config.tablesPerWorkspace) throw new AppError(`A workspace holds up to ${config.tablesPerWorkspace} tables.`);
      const id = this.save(this.doc.tables, i as Partial<TableDef>, () => ({ ...(i as TableDef), partialDay: i.partialDay ?? null, rows: 0, firstDay: null, lastDay: null, hasHours: false }));
      if (!i.id) this.data[id] = engine.emptyColumns(c, i.columns.length - c);
      else {
        const d = this.data[id];
        while (d.c.length < c) d.c.push({ values: [''], codes: new Uint32Array(d.count) });
        while (d.n.length < i.columns.length - c) d.n.push(new Float64Array(d.count).fill(NaN));
      }
      await this.keep([id]);
      return { id };
    },
    'table.delete': async ({ id }) => {
      const lost = new Set(this.doc.metrics.filter((m) => basesOf(this.doc, m).some((b) => b.tableId === id)).map((m) => m.id));
      this.doc.tables = this.doc.tables.filter((t) => t.id !== id);
      this.doc.imports = this.doc.imports.filter((x) => x.tableId !== id);
      this.doc.metrics = this.doc.metrics.filter((m) => !lost.has(m.id));
      for (const d of this.doc.dashboards) d.charts = d.charts.filter((c) => !c.metricIds.some((m) => lost.has(m)));
      delete this.data[id];
      await this.keep([id]);
    },
    'import.start': async (i: OpInput<'import.start'>) => {
      let t: TableDef;
      if (i.table) {
        if (this.doc.tables.length >= config.tablesPerWorkspace) throw new AppError(`A workspace holds up to ${config.tablesPerWorkspace} tables.`);
        t = { ...(i.table as TableDef), id: makeId(), partialDay: null, rows: 0, firstDay: null, lastDay: null, hasHours: false };
        const c = t.columns.filter((x) => x.kind === 'category').length;
        this.data[t.id] = engine.emptyColumns(c, t.columns.length - c);
        // It joins the others once its rows are in, so closing the page leaves nothing.
        this.drafts.set(t.id, t);
      } else t = this.table(i.tableId!);
      if (i.mode === 'update' && !t.keyColumn) throw new AppError('Choose a key column for this table before updating by key.');
      const id = makeId();
      this.doc.imports.unshift({
        id, tableId: t.id, tableName: t.name, mode: i.mode, source: 'csv', fileName: i.fileName, status: 'open', added: 0, removed: 0,
        skipped: i.skipped, by: you, at: Date.now(), mapped: i.mapped
      });
      return { state: 'open', id, tableId: t.id, parts: i.parts, have: [], at: Date.now() };
    },
    'import.rows': async (i: OpInput<'import.rows'>) => {
      const imp = this.importOf(i.id);
      const start = this.data[imp.tableId].count;
      const d = engine.append(this.data[imp.tableId], i.rows as RowIn[], imp.id);
      d.removed.fill(engine.importIndex(d, imp.id) + 1, start);
      this.data[imp.tableId] = d;
      return { state: 'open' };
    },
    'import.commit': async (i) => {
      const imp = this.importOf(i.id);
      const t = this.table(imp.tableId);
      const d = this.data[t.id];
      const mine = engine.importIndex(d, imp.id);
      const own = (k: number) => d.from[k] === mine;
      let staged = 0;
      for (let k = 0; k < d.count; k++) if (own(k)) staged++;
      let removed = 0;
      if (imp.mode === 'update') {
        const cats = t.columns.filter((c) => c.kind === 'category');
        const nums = t.columns.filter((c) => c.kind !== 'category');
        const key = d.c[cats.findIndex((c) => c.id === t.keyColumn)].codes;
        const old = new Map<number, number>();
        for (let k = 0; k < d.count; k++) if (!own(k) && !d.removed[k]) old.set(key[k], k);
        const keys = new Set<number>();
        for (let k = 0; k < d.count; k++) {
          if (!own(k)) continue;
          keys.add(key[k]);
          const o = old.get(key[k]);
          if (o === undefined) continue;
          cats.forEach((c, j) => !imp.mapped.includes(c.id) && (d.c[j].codes[k] = d.c[j].codes[o]));
          nums.forEach((c, j) => !imp.mapped.includes(c.id) && (d.n[j][k] = d.n[j][o]));
        }
        for (let k = 0; k < d.count; k++) {
          if (own(k) || d.removed[k] || !keys.has(key[k])) continue;
          d.removed[k] = mine + 1;
          removed++;
        }
      } else if (imp.mode === 'replace') for (let k = 0; k < d.count; k++) {
        if (own(k) || d.removed[k]) continue;
        d.removed[k] = mine + 1;
        removed++;
      }
      if (this.rowsHeld() - removed + staged > config.rowsPerWorkspace) {
        for (let k = 0; k < d.count; k++) if (!own(k) && d.removed[k] === mine + 1) d.removed[k] = 0;
        throw new AppError(`A workspace holds up to ${config.rowsPerWorkspace.toLocaleString('en-US')} rows. Delete some data first.`);
      }
      for (let k = 0; k < d.count; k++) if (own(k)) d.removed[k] = 0;
      Object.assign(imp, { status: 'done', added: staged, removed });
      if (this.drafts.delete(t.id)) this.doc.tables.push(t);
      this.measureTable(t.id);
      await this.keep([t.id]);
    },
    'import.cancel': async (i) => {
      const imp = this.importOf(i.id);
      if (imp.status !== 'open') return;
      const mine = engine.importIndex(this.data[imp.tableId], imp.id);
      const d = this.data[imp.tableId];
      this.data[imp.tableId] = engine.keepRows(d, (k) => d.from[k] !== mine);
      this.doc.imports = this.doc.imports.filter((x) => x.id !== imp.id);
      if (this.drafts.delete(imp.tableId)) delete this.data[imp.tableId];
    },
    'import.undo': async (i) => {
      const imp = this.importOf(i.id);
      if (imp.status !== 'done') throw new AppError('This import is already undone.');
      if (Date.now() - imp.at > config.undoHours * 3_600_000) throw new AppError(`Imports can be undone for ${config.undoHours} hours. This one is older.`);
      const d = this.data[imp.tableId];
      const mine = engine.importIndex(d, imp.id);
      for (let k = 0; k < d.count; k++)
        if (d.from[k] === mine && d.removed[k]) throw new AppError('A later import changed these rows. Undo that one first.');
      for (let k = 0; k < d.count; k++) if (d.removed[k] === mine + 1) d.removed[k] = 0;
      this.data[imp.tableId] = engine.keepRows(d, (k) => d.from[k] !== mine);
      imp.status = 'undone';
      this.measureTable(imp.tableId);
      await this.keep([imp.tableId]);
    },
    'imports.list': async () => structuredClone(this.doc.imports.filter((x) => x.status !== 'open')),
    'rows.list': async (i) => engine.listRows(this.table(i.tableId), this.data[i.tableId], i),
    'rows.delete': async (i: OpInput<'rows.delete'>) => {
      const t = this.table(i.tableId);
      const d = this.data[t.id];
      const id = makeId();
      const mark = engine.importIndex(d, id) + 1;
      const ids = new Set(i.ids);
      let removed = 0;
      for (let k = 0; k < d.count; k++) {
        if (d.removed[k] || !ids.has(d.id[k])) continue;
        d.removed[k] = mark;
        removed++;
      }
      this.doc.imports.unshift({ id, tableId: t.id, tableName: t.name, mode: 'delete', source: 'app', fileName: '', status: 'done', added: 0, removed, skipped: 0, by: you, at: Date.now(), mapped: [] });
      this.measureTable(t.id);
      await this.keep([t.id]);
      return { id };
    },
    'metric.save': async (i) => {
      const id = this.save(this.doc.metrics, i, () => ({ ...i, position: i.position ?? Math.max(0, ...this.doc.metrics.map((m) => m.position)) + 1 }));
      await this.keep();
      return { id };
    },
    'metric.delete': async ({ id }) => {
      const r = this.doc.metrics.find((m) => m.def.kind === 'ratio' && (m.def.top === id || m.def.bottom === id));
      if (r) throw new AppError(`“${r.name}” is computed from this metric. Delete that one first.`);
      const used = this.doc.dashboards.find((d) => d.charts.some((c) => c.metricIds.includes(id)));
      if (used) throw new AppError(`A chart on “${used.name}” shows this metric. Remove the chart first.`);
      this.doc.metrics = this.doc.metrics.filter((m) => m.id !== id);
      await this.keep();
    },
    'dashboard.save': async (i) => {
      i.charts = i.charts.map((c: Dashboard['charts'][number]) => ({ ...c, id: c.id.startsWith('new') ? makeId() : c.id }));
      const id = this.save(this.doc.dashboards, i, () => ({ ...i, position: this.doc.dashboards.length }));
      await this.keep();
      return { id, charts: i.charts.map((c: { id: string }) => c.id) };
    },
    'dashboard.delete': async ({ id }) => {
      this.doc.dashboards = this.doc.dashboards.filter((d) => d.id !== id);
      await this.keep();
    },
    'note.save': async (i) => {
      const id = this.save(this.doc.notes, i, () => ({ ...i, author: you }));
      this.doc.notes.sort((a, b) => a.from - b.from);
      await this.keep();
      return { id };
    },
    'note.delete': async ({ id }) => {
      this.doc.notes = this.doc.notes.filter((n) => n.id !== id);
      await this.keep();
    }
  };
  private importOf(id: string) {
    const imp = this.doc.imports.find((x) => x.id === id);
    if (!imp) throw new AppError('This import no longer exists.', 404);
    return imp;
  }
}
