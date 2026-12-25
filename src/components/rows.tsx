import { useQuery } from '@tanstack/react-query';
import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react';
import { useState } from 'react';
import { useWorkspace } from '~/client/workspace';
import { plainNumber } from '~/core/csv';
import { isoDay, showDay, type Range } from '~/core/dates';
import { count, show } from '~/core/format';
import type { Filter, RowOut, TableDef } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';

export const cell = (v: number | null, c: { kind: string; scale: number }) =>
  v === null ? '' : c.kind === 'money' ? show(v / 10 ** c.scale, 'money', c.scale) : (v / 10 ** c.scale).toLocaleString('en-US', { minimumFractionDigits: c.scale });
export const rowsToCsv = (t: TableDef, rows: RowOut[]): (string | number | null)[][] => {
  const cats = t.columns.filter((c) => c.kind === 'category');
  const nums = t.columns.filter((c) => c.kind !== 'category');
  return [
    [t.dateName, ...(t.hasHours ? ['Hour'] : []), ...cats.map((c) => c.name), ...nums.map((c) => c.name)],
    ...rows.map((r) => [isoDay(r.day), ...(t.hasHours ? [r.hour] : []), ...r.c, ...r.n.map((v, i) => (v === null ? null : Number(plainNumber(v, nums[i].scale))))])
  ];
};

/** Rows straight from the table, a page at a time. */
export function RowsTable({ table, range, filters, search = '', selected, onSelect, dense, lead }: { table: TableDef; range: Range | null; filters: Filter[]; search?: string; selected?: Set<number>; onSelect?: (s: Set<number>) => void; dense?: boolean; /** The number to show first, right after the date. */ lead?: string | null }) {
  const { store, version, meta } = useWorkspace();
  const key = JSON.stringify([range, filters, search]);
  const [at, setAt] = useState({ key, page: 0 });
  const page = at.key === key ? at.page : 0;
  const q = useQuery({
    queryKey: ['rows', store.mode, meta.id, version, table.id, key, page],
    queryFn: () => store.call('rows.list', { tableId: table.id, range, filters, search, page }),
    placeholderData: (old) => old
  });
  if (q.isError)
    return (
      <div className='space-y-2 py-4'>
        <p className='text-destructive'>{q.error.message}</p>
        <Button size='sm' variant='outline' onClick={() => q.refetch()}>Try again</Button>
      </div>
    );
  if (!q.data) return <div className='skeleton h-80' role='status' aria-label='Loading rows' />;
  const cats = table.columns.filter((c) => c.kind === 'category');
  const nums = table.columns.filter((c) => c.kind !== 'category');
  const first = nums.findIndex((c) => c.id === lead);
  const { rows, total, pageSize } = q.data;
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const pad = dense ? 'px-2 py-1' : 'px-3 py-1.5';
  return (
    <div className={q.isPlaceholderData ? 'opacity-60' : ''}>
      <div className='max-w-full overflow-x-auto' tabIndex={0} role='region' aria-label={`Rows of ${table.name}`}>
        <table className='figures w-full text-sm whitespace-nowrap'>
          <thead>
            <tr className='border-b border-foreground text-left font-narrow text-muted-foreground'>
              {onSelect && (
                <th className={pad}>
                  <Checkbox aria-label='Select every row on this page' checked={rows.length > 0 && rows.every((r) => selected!.has(r.id))} onCheckedChange={(v) => onSelect(new Set(v ? [...selected!, ...rows.map((r) => r.id)] : [...selected!].filter((i) => !rows.some((r) => r.id === i))))} />
                </th>
              )}
              <th className={`${pad} font-medium first:pl-0`}>{table.dateName}</th>
              {first >= 0 && <th className={`${pad} text-right font-medium text-foreground`}>{nums[first].name}</th>}
              {cats.map((c) => <th key={c.id} className={`${pad} font-medium`}>{c.name}</th>)}
              {nums.map((c, i) => i !== first && <th key={c.id} className={`${pad} text-right font-medium`}>{c.name}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className='border-b hover:bg-muted'>
                {onSelect && (
                  <td className={pad}>
                    <Checkbox aria-label={`Select the row of ${showDay(r.day)}`} checked={selected!.has(r.id)} onCheckedChange={(v) => {
                      const s = new Set(selected);
                      if (v) s.add(r.id);
                      else s.delete(r.id);
                      onSelect(s);
                    }} />
                  </td>
                )}
                <td className={`${pad} first:pl-0`}>{showDay(r.day)}{r.hour !== null && `, ${r.hour % 12 || 12} ${r.hour < 12 ? 'AM' : 'PM'}`}</td>
                {first >= 0 && <td className={`${pad} text-right font-medium`}>{cell(r.n[first], nums[first])}</td>}
                {r.c.map((v, i) => <td key={i} className={`${pad} max-w-60 truncate`}>{v}</td>)}
                {r.n.map((v, i) => i !== first && <td key={i} className={`${pad} text-right`}>{cell(v, nums[i])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p className='py-8 text-center text-muted-foreground'>No rows match.</p>}
      </div>
      <div className='flex items-center justify-between pt-2 text-sm text-muted-foreground'>
        <span className='figures'>{count(total, 'row')}</span>
        {pages > 1 && (
          <span className='figures flex items-center gap-1'>
            <Button variant='ghost' size='icon-sm' aria-label='Previous page' disabled={!page} onClick={() => setAt({ key, page: page - 1 })}><ChevronLeftIcon /></Button>
            {(page + 1).toLocaleString('en-US')} of {pages.toLocaleString('en-US')}
            <Button variant='ghost' size='icon-sm' aria-label='Next page' disabled={page >= pages - 1} onClick={() => setAt({ key, page: page + 1 })}><ChevronRightIcon /></Button>
          </span>
        )}
      </div>
    </div>
  );
}
