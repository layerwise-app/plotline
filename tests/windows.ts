import { vi } from 'vitest';
import type { Store } from '~/client/ask';
import type { Person } from '~/server/access';
import type { OpName } from '~/server/ops';
import { call, workspace } from './helpers';
import { pace, raw, resetWorld } from './workers';

/** When a window closes: `asked` loses the request, `answered` only its answer. */
export type Stop = { after: number; lost: 'asked' | 'answered' };
/** A browser window of its own, which can close after some number of calls. */
export async function openWindow(who: Person, ws: string, stop?: Stop) {
  vi.resetModules();
  const { AppError } = await import('~/client/ask');
  const uploads = await import('~/client/uploads');
  const log: OpName[] = [];
  const closed = () => new AppError('The window closed.', 499);
  let at = 0;
  const store = {
    mode: 'live',
    async call(op: OpName, input: never) {
      const n = at++;
      if (stop && (n > stop.after || (n === stop.after && stop.lost === 'asked'))) throw closed();
      log.push(op);
      try {
        const out = await call(who, ws, op, JSON.parse(JSON.stringify(input)) as never);
        if (stop && n === stop.after) throw closed();
        return JSON.parse(JSON.stringify(out ?? null));
      } catch (e) {
        throw e instanceof AppError ? e : new AppError((e as Error).message, (e as { status?: number }).status ?? 500);
      }
    }
  } as unknown as Store;
  return { ...uploads, store, log, calls: () => at };
}
export const stops = (calls: number): Stop[] => Array.from({ length: calls }, (_, after) => [{ after, lost: 'asked' as const }, { after, lost: 'answered' as const }]).flat();

/** Calls from 2 windows now mix in a different order each time. */
export function mixed(next: () => number) {
  pace.wait = () => new Promise((ok) => setTimeout(ok, next() * 4));
}

const list = (text: string, ...p: string[]) => raw().prepare(text).all(...p) as Record<string, any>[];
const values = (r: Record<string, any>) => JSON.stringify(Object.entries(r).flatMap(([k, v]) => (['id', 'table_id', 'import_id'].includes(k) ? [] : [v])));
/** Everything a workspace shows, with names in place of IDs. */
export function contents(ws: string) {
  const meta = {
    tables: list('SELECT id, name, date_name, columns, key_column, partial_day, has_hours FROM data_table WHERE workspace_id = ? AND draft = 0 ORDER BY name', ws),
    metrics: list('SELECT id, name, meaning, unit, up_is_good, followed, position, def FROM metric WHERE workspace_id = ? ORDER BY position', ws),
    dashboards: list('SELECT id, name, about, position FROM dashboard WHERE workspace_id = ? ORDER BY position', ws),
    charts: list('SELECT dashboard_id, position, config FROM chart WHERE workspace_id = ? ORDER BY dashboard_id, position', ws),
    notes: list('SELECT from_day, to_day, text FROM note WHERE workspace_id = ? ORDER BY from_day, text', ws)
  };
  const rows: Record<string, { rows: string[]; daily: string[] }> = Object.fromEntries(meta.tables.map((t) => [t.name, {
    rows: list('SELECT * FROM data_row WHERE table_id = ? AND removed_by IS NULL', t.id).map((r) => values(r)).sort(),
    daily: list('SELECT * FROM daily WHERE table_id = ? ORDER BY slot, day, value', t.id).map((r) => values(r))
  }]));
  let text = JSON.stringify({ ...meta, charts: meta.charts.sort((a, b) => String(name(a)).localeCompare(String(name(b))) || a.position - b.position) });
  function name(c: Record<string, any>) {
    return meta.dashboards.find((d) => d.id === c.dashboard_id)?.name;
  }
  for (const [kind, l] of Object.entries(meta)) for (const x of l) if (x.id) text = text.replaceAll(x.id, `${kind}:${x.name}`);
  return { text, rows };
}
/** Rows that belong to nothing, which no screen would ever show. */
export const strays = () => ({
  rows: list('SELECT COUNT(*) AS n FROM data_row WHERE import_id NOT IN (SELECT id FROM data_import)')[0].n,
  daily: list('SELECT COUNT(*) AS n FROM daily WHERE table_id NOT IN (SELECT id FROM data_table)')[0].n,
  parts: list('SELECT COUNT(*) AS n FROM import_part WHERE import_id NOT IN (SELECT id FROM data_import)')[0].n,
  drafts: list('SELECT COUNT(*) AS n FROM data_table WHERE draft = 1')[0].n
});
export const none = { rows: 0, daily: 0, parts: 0, drafts: 0 };
export const unfinished = async (who: Person, ws: string) => (await call(who, ws, 'workspace.get', {})).unfinished;

/** What 1 load without any trouble gives. Same for every test. */
let whole: ReturnType<typeof contents> | null = null;
export const sample = { calls: 0 };
export async function wholeSample() {
  if (whole) return whole;
  const { owner, ws } = await workspace('Whole');
  const w = await openWindow(owner, ws);
  await w.loadSample(w.store, ws);
  sample.calls = w.calls();
  whole = contents(ws);
  resetWorld();
  return whole;
}
