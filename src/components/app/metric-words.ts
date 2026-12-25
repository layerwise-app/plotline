import { showKey } from '~/core/format';
import { columnById } from '~/core/metrics';
import type { Metric, WorkspaceMeta } from '~/core/types';

/** A definition in words, such as "Sum of Revenue in Bookings". */
export function metricWords(meta: WorkspaceMeta, m: Pick<Metric, 'def'>): string {
  const d = m.def;
  if (d.kind === 'ratio') {
    const name = (id: string) => meta.metrics.find((x) => x.id === id)?.name ?? 'a deleted metric';
    return `${name(d.top)} divided by ${name(d.bottom).toLowerCase()}`;
  }
  const t = meta.tables.find((x) => x.id === d.tableId);
  const c = columnById(t, d.column)?.name ?? '';
  const what = { sum: `Sum of ${c}`, count: 'Number of rows', average: `Average of ${c}`, distinct: `Different values of ${c}` }[d.agg];
  const where = d.filters.map((f) => `${columnById(t, f.column)?.name} ${f.not ? 'is not' : 'is'} ${f.values.map(showKey).join(' or ')}`).join(' and ');
  return `${what} in ${t?.name ?? 'a deleted table'}${where && `, where ${where}`}`;
}
