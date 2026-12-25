/**
 * Stands in for `cloudflare:workers` in tests. `DB` is a real SQLite database
 * with the project's own migrations behind the D1 interface, so tests run the
 * same SQL as the app. Email and Storage only record what they were given.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

let sqlite = open();
function open() {
  const d = new DatabaseSync(':memory:');
  d.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync('drizzle').sort())
    d.exec(readFileSync(`drizzle/${name}/migration.sql`, 'utf8').replaceAll('--> statement-breakpoint', ''));
  return d;
}
export const raw = () => sqlite;
export const mail: { to: string; subject: string; html?: string; text?: string }[] = [];
export const files = new Map<string, unknown>();
export function resetWorld() {
  sqlite.close();
  sqlite = open();
  mail.length = 0;
  files.clear();
}

/** Makes database calls take time, so calls from 2 windows mix. */
export const pace: { wait: (() => Promise<unknown>) | null } = { wait: null };

class Statement {
  constructor(readonly text: string, readonly params: SQLInputValue[] = []) {}
  bind(...params: unknown[]) {
    if (params.length > 100) throw new Error('D1 allows 100 bound parameters.');
    if (params.some((p) => typeof p === 'string' && Buffer.byteLength(p) > 2_000_000)) throw new Error('D1 allows 2 MB in 1 parameter.');
    return new Statement(this.text, params.map((p) => (typeof p === 'boolean' ? Number(p) : (p as SQLInputValue))));
  }
  exec() {
    if (Buffer.byteLength(this.text) > 100_000) throw new Error('D1 allows 100 KB in 1 statement.');
    const s = sqlite.prepare(this.text);
    const reads = /^\s*(select|with)/i.test(this.text) || /returning/i.test(this.text);
    if (reads) return { results: s.all(...this.params).map((r) => ({ ...r })), success: true, meta: { changes: 0 } };
    const r = s.run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes) } };
  }
  async all() { await pace.wait?.(); return this.exec(); }
  async run() { await pace.wait?.(); return this.exec(); }
  async first(column?: string) {
    await pace.wait?.();
    const r = this.exec().results[0] as Record<string, unknown> | undefined;
    return r ? (column ? r[column] : r) : null;
  }
  async raw() {
    await pace.wait?.();
    const s = sqlite.prepare(this.text);
    s.setReturnArrays(true);
    return s.all(...this.params);
  }
}
const DB = {
  prepare: (text: string) => new Statement(text),
  async batch(list: Statement[]) {
    await pace.wait?.();
    sqlite.exec('BEGIN');
    try {
      const out = list.map((s) => s.exec());
      sqlite.exec('COMMIT');
      return out;
    } catch (e) {
      sqlite.exec('ROLLBACK');
      throw e;
    }
  }
};
export const env = {
  DB,
  EMAIL: { send: async (m: (typeof mail)[number]) => (mail.push(m), { data: { id: String(mail.length) }, error: null }) },
  STORAGE: {
    put: async (k: string, v: unknown) => void files.set(k, v),
    get: async (k: string) => (files.has(k) ? { body: files.get(k) } : null),
    delete: async (k: string | string[]) => [k].flat().forEach((x) => files.delete(x))
  }
};
