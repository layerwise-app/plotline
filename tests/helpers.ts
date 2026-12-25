import type { Column, RowIn, TableDef } from '~/core/types';
import { createWorkspace, tableIn, type Person } from '~/server/access';
import { runOp, type OpInput, type OpName, type OpOutput } from '~/server/ops';
import { raw } from './workers';

export const ORIGIN = 'https://plotline.test';
let n = 0;
export function person(name: string): Person {
  const p = { id: `u${++n}`, name, email: `${name.toLowerCase()}${n}@example.com` };
  raw().prepare('INSERT INTO user (id, name, email, email_verified, created_at, updated_at) VALUES (?, ?, ?, 1, 0, 0)').run(p.id, p.name, p.email);
  return p;
}
export const call = <K extends OpName>(who: Person, ws: string, op: K, input: OpInput<K>) => runOp(who, ORIGIN, ws, op, input) as Promise<OpOutput<K>>;
export async function workspace(name = 'Ada') {
  const owner = person(name);
  return { owner, ws: await createWorkspace(owner, `${name}’s numbers`) };
}
export function join(ws: string, who: Person, role: string) {
  raw().prepare('INSERT INTO member (workspace_id, user_id, role, created_at) VALUES (?, ?, ?, 0)').run(ws, who.id, role);
}
export const columns: Column[] = [
  { id: 'c1', name: 'Order', kind: 'category', scale: 0 },
  { id: 'c2', name: 'City', kind: 'category', scale: 0 },
  { id: 'n1', name: 'Amount', kind: 'money', scale: 2 },
  { id: 'n2', name: 'Items', kind: 'number', scale: 0 }
];
export async function table(who: Person, ws: string, name = 'Orders'): Promise<TableDef> {
  const { id } = await call(who, ws, 'table.save', { name, dateName: 'Day', columns, keyColumn: 'c1', partialDay: null });
  return tableIn(ws, id);
}
export const row = (day: number, order: string, city: string, amount: number | null, items: number | null = 1): RowIn => ({
  day, hour: null, at: null, c: [order, city], n: [amount, items]
});
/** An upload of 1 part that matches no earlier one. */
export const once = () => ({ parts: 1, total: 1, fingerprint: (++n).toString(16).padStart(64, '0') });
export async function upload(who: Person, ws: string, tableId: string, rows: RowIn[], mode: 'add' | 'replace' | 'update' = 'add', mapped = ['c1', 'c2', 'n1', 'n2']) {
  const { id } = await call(who, ws, 'import.start', { tableId, mode, fileName: 'orders.csv', mapped, skipped: 0, ...once() });
  await call(who, ws, 'import.rows', { id, part: 0, rows });
  await call(who, ws, 'import.commit', { id });
  return id;
}
/** A small seeded random source, so a failing run can be repeated. */
export function random(seed: number) {
  let x = seed;
  const next = () => {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
    return x / 2 ** 32;
  };
  return { next, int: (a: number, b: number) => a + Math.floor(next() * (b - a + 1)), pick: <T,>(l: T[]) => l[Math.floor(next() * l.length)] };
}
