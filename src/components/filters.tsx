import { PlusIcon, XIcon } from 'lucide-react';
import { useState } from 'react';
import { useTime } from '~/client/time';
import { useWorkspace, useAskMany } from '~/client/workspace';
import { useQuery } from '@tanstack/react-query';
import { showKey } from '~/core/format';
import { categoriesOf, splitsOf } from '~/core/metrics';
import type { Filter } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Input } from '~/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '~/components/ui/popover';

export const withFilter = (filters: Filter[], column: string, value: string): Filter[] => [
  ...filters.filter((f) => f.column.toLowerCase() !== column.toLowerCase()),
  { column, values: [value] }
];
const say = (f: Filter) => `${f.column} ${f.not ? 'is not' : 'is'} ${f.values.length > 2 ? `${showKey(f.values[0])} or ${f.values.length - 1} more` : f.values.map(showKey).join(' or ')}`;

export function FilterChips({ filters, onChange, label }: { filters: Filter[]; onChange: (f: Filter[]) => void; label?: string }) {
  if (!filters.length) return null;
  return (
    <div className='flex flex-wrap items-center gap-1.5 text-sm'>
      {label && <span className='text-muted-foreground'>{label}</span>}
      {filters.map((f, i) => (
        <span key={i} className='inline-flex h-8 items-center rounded-sm bg-wash pl-2.5'>
          {say(f)}
          <button className='grid size-8 place-items-center' aria-label={`Remove the filter ${say(f)}`} onClick={() => onChange(filters.filter((_, k) => k !== i))}>
            <XIcon className='size-3.5' />
          </button>
        </span>
      ))}
    </div>
  );
}

/** Picks values of one category. Values come sorted by how many rows they have. */
export function AddFilter({ filters, onChange, only, tables, label = 'Filter' }: { filters: Filter[]; onChange: (f: Filter[]) => void; only?: string[]; tables?: string[]; label?: string }) {
  const { meta } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [column, setColumn] = useState<string | null>(null);
  const names = new Map<string, string>();
  for (const t of meta.tables)
    if (!tables || tables.includes(t.id)) for (const c of categoriesOf(t)) if (!only || only.some((o) => o.toLowerCase() === c.name.toLowerCase())) names.set(c.name.toLowerCase(), names.get(c.name.toLowerCase()) ?? c.name);
  if (!names.size) return null;
  const current = filters.find((f) => f.column.toLowerCase() === column?.toLowerCase());
  return (
    <Popover open={open} onOpenChange={(o) => (setOpen(o), o || setColumn(null))}>
      <PopoverTrigger asChild>
        <Button variant='outline' size='sm' data-shortcut='filter'>
          <PlusIcon /> {label}
        </Button>
      </PopoverTrigger>
      <PopoverContent align='start' className='w-72 gap-2 p-2'>
        {column === null ? (
          <ul>
            {[...names.values()].map((n) => (
              <li key={n}>
                <button className='w-full rounded-sm px-2 py-1.5 text-left text-[0.9375rem] hover:bg-muted' onClick={() => setColumn(n)}>{n}</button>
              </li>
            ))}
          </ul>
        ) : (
          <Values key={column} column={column} tables={tables} current={current} onApply={(f) => {
            onChange([...filters.filter((x) => x !== current), ...(f.values.length ? [f] : [])]);
            setOpen(false);
            setColumn(null);
          }} />
        )}
      </PopoverContent>
    </Popover>
  );
}

function Values({ column, current, tables, onApply }: { column: string; current?: Filter; tables?: string[]; onApply: (f: Filter) => void }) {
  const { meta, store } = useWorkspace();
  const { first, last } = useTime();
  const ask = useAskMany();
  const [picked, setPicked] = useState(new Set(current?.values));
  const [not, setNot] = useState(current?.not ?? false);
  const [search, setSearch] = useState('');
  const values = useQuery({
    queryKey: ['values', store.mode, meta.id, column, tables, first, last],
    queryFn: async () => {
      const want = column.toLowerCase();
      // A shared link only answers for its own charts, so they list the values.
      if (store.mode === 'shared') {
        const found = await Promise.all(
          meta.dashboards[0].charts.map(async (chart) => {
            const metric = meta.metrics.find((m) => m.id === chart.metricIds[0]);
            if (!metric || !splitsOf(meta, metric).some((s) => s.toLowerCase() === want)) return [];
            const r = await store.ask({ chart, metricId: metric.id, split: column, filters: [], q: 'totals', ranges: [{ from: first, to: last }] });
            return [r.top, r.bottom].flatMap((a) => (a && 'folded' in a ? a.groups.map((g) => g.key) : []));
          })
        );
        return [...new Set(found.flat())];
      }
      // Any metric that reads a table with this category can list its values.
      const lists = await Promise.all(
        meta.tables.filter((t) => (!tables || tables.includes(t.id)) && categoriesOf(t).some((c) => c.name.toLowerCase() === want)).map(async (t) => {
          const m = meta.metrics.find((x) => x.def.kind === 'base' && x.def.tableId === t.id && !x.def.filters.length);
          if (!m) return [];
          return (await ask({ metricId: m.id, split: column }, [{ from: first, to: last }])).top.groups.map((g) => g.key);
        })
      );
      return [...new Set(lists.flat())];
    }
  });
  const list = (values.data ?? []).filter((v) => showKey(v).toLowerCase().includes(search.toLowerCase()));
  return (
    <form className='flex flex-col gap-2 p-1' onSubmit={(e) => (e.preventDefault(), onApply({ column, values: [...picked], ...(not ? { not: true } : {}) }))}>
      <div className='flex items-center justify-between'>
        <b className='font-medium'>{column}</b>
        <label className='flex items-center gap-2 text-sm'>
          <Checkbox checked={not} onCheckedChange={(v) => setNot(v === true)} /> Leave these out
        </label>
      </div>
      {(values.data?.length ?? 0) > 8 && <Input autoFocus value={search} onChange={(e) => setSearch(e.target.value)} placeholder={`Find a ${column.toLowerCase()}`} aria-label={`Find a ${column.toLowerCase()}`} className='h-8' />}
      <ul className='max-h-64 overflow-y-auto'>
        {values.isPending && <li className='skeleton h-24' role='status' aria-label='Loading values' />}
        {values.isError && <li className='py-2 text-destructive'>The values could not be loaded.</li>}
        {values.isSuccess && !list.length && <li className='py-2 text-muted-foreground'>No values match.</li>}
        {list.map((v) => (
          <li key={v}>
            <label className='flex min-h-8 items-center gap-2 rounded-sm px-1 text-[0.9375rem] hover:bg-muted'>
              <Checkbox checked={picked.has(v)} onCheckedChange={(c) => setPicked((p) => {
                const n = new Set(p);
                if (c) n.add(v);
                else n.delete(v);
                return n;
              })} />
              {showKey(v)}
            </label>
          </li>
        ))}
      </ul>
      <Button size='sm' type='submit'>{picked.size ? 'Apply' : current ? 'Remove filter' : 'Apply'}</Button>
    </form>
  );
}
