import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useDeferredValue, useState } from 'react';
import { toast } from 'sonner';
import { config } from '~/config';
import { useAction, useCan, useWorkspace } from '~/client/workspace';
import { showRange } from '~/core/dates';
import { count } from '~/core/format';
import { basesOf } from '~/core/metrics';
import type { ColumnKind, Filter, TableDef } from '~/core/types';
import { downloadCsv, fileName } from '~/components/chart/export';
import { AddFilter, FilterChips } from '~/components/filters';
import { RowsTable, rowsToCsv } from '~/components/rows';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { seo } from '~/utils/seo';
import { ImportList } from './dashboard.$ws.data';

export const Route = createFileRoute('/dashboard/$ws/tables/$id')({
  head: () => seo({ title: 'Table, Plotline', noindex: true }),
  component: TablePage
});
const kinds: Record<ColumnKind, string> = { category: 'Category', number: 'Whole number', decimal: 'Decimal number', money: 'Money' };

function TablePage() {
  const { id } = Route.useParams();
  const { meta, store } = useWorkspace();
  const can = useCan('editor');
  const run = useAction();
  const navigate = useNavigate();
  const table = meta.tables.find((t) => t.id === id);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [typed, setTyped] = useState('');
  const search = useDeferredValue(typed);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const [dialog, setDialog] = useState<'columns' | 'delete' | null>(null);
  const [saving, setSaving] = useState(false);
  if (!table)
    return (
      <div className='py-16'>
        <h1 className='text-2xl font-semibold'>This table isn’t here</h1>
        <p className='mt-1 mb-4 text-muted-foreground'>It may have been deleted.</p>
        <Button asChild><Link to='/dashboard/$ws/data' params={{ ws: meta.id }}>All data</Link></Button>
      </div>
    );
  const slots = filters.flatMap((f) => {
    const c = table.columns.find((x) => x.kind === 'category' && x.name.toLowerCase() === f.column.toLowerCase());
    return c ? [{ ...f, column: c.id }] : [];
  });
  const used = meta.metrics.filter((m) => basesOf(meta, m).some((b) => b.tableId === id)).length;
  const exportRows = async () => {
    setSaving(true);
    try {
      const first = await store.call('rows.list', { tableId: id, range: null, filters: slots, search, page: 0 });
      const rows = [...first.rows];
      const pages = Math.min(200, Math.ceil(first.total / first.pageSize));
      for (let p = 1; p < pages; p++) rows.push(...(await store.call('rows.list', { tableId: id, range: null, filters: slots, search, page: p })).rows);
      downloadCsv(fileName(table.name, '', 'csv'), rowsToCsv(table, rows));
      if (first.total > rows.length) toast(`Saved the latest ${rows.length.toLocaleString('en-US')} rows. Add a filter to save others.`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className='pb-10'>
      <p className='eyebrow'><Link to='/dashboard/$ws/data' params={{ ws: meta.id }} className='underline underline-offset-3'>Data</Link></p>
      <header className='flex flex-wrap items-end justify-between gap-4'>
        <div>
          <h1 className='text-3xl leading-10 font-semibold'>{table.name}</h1>
          <p className='figures text-muted-foreground'>{count(table.rows, 'row')}{table.firstDay !== null && `, ${showRange({ from: table.firstDay, to: table.lastDay! })}`}</p>
        </div>
        {can && (
          <div className='flex flex-wrap gap-2'>
            <Button variant='ghost' size='sm' className='text-destructive' onClick={() => setDialog('delete')}>Delete table</Button>
            <Button variant='outline' size='sm' onClick={() => setDialog('columns')}>Columns</Button>
            <Button size='sm' asChild><Link to='/dashboard/$ws/upload' params={{ ws: meta.id }} search={{ table: id }}>Upload rows</Link></Button>
          </div>
        )}
      </header>
      <div className='mt-6 mb-3 flex flex-wrap items-center gap-2'>
        <Input type='search' aria-label='Search rows' placeholder='Search categories' className='h-8 w-56' value={typed} onChange={(e) => setTyped(e.target.value)} />
        <FilterChips filters={filters} onChange={setFilters} />
        <AddFilter filters={filters} onChange={setFilters} tables={[id]} />
        <span className='grow' />
        {picked.size > 0 && <Button size='sm' variant='destructive' onClick={async () => {
          const r = await run('rows.delete', { tableId: id, ids: [...picked].slice(0, 500) });
          if (!r) return;
          setPicked(new Set());
          toast(`${count(Math.min(500, picked.size), 'row')} deleted.`, { action: { label: 'Undo', onClick: () => void run('import.undo', { id: r.id }, { done: 'The rows are back.' }) } });
        }}>Delete {count(picked.size, 'row')}</Button>}
        <Button size='sm' variant='outline' disabled={saving || !table.rows} onClick={() => void exportRows()}>{saving ? 'Saving…' : 'Save as CSV'}</Button>
      </div>
      <RowsTable table={table} range={null} filters={slots} search={search} selected={can ? picked : undefined} onSelect={can ? setPicked : undefined} />
      <section className='mt-12 max-w-5xl'>
        <h2 className='border-b border-foreground pb-1.5 text-lg font-semibold'>Imports</h2>
        <ImportList tableId={id} />
      </section>
      <Dialog open={dialog === 'columns'} onOpenChange={() => setDialog(null)}>
        <DialogContent className='sm:max-w-xl'><Columns table={table} onClose={() => setDialog(null)} /></DialogContent>
      </Dialog>
      <Dialog open={dialog === 'delete'} onOpenChange={() => setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete “{table.name}”?</DialogTitle>
            <DialogDescription>This removes {count(table.rows, 'row')}{used > 0 && `, ${count(used, 'metric')} that read them, and their charts`}. It can’t be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant='outline' onClick={() => setDialog(null)}>Keep it</Button>
            <Button variant='destructive' onClick={async () => {
              if (await run('table.delete', { id })) await navigate({ to: '/dashboard/$ws/data', params: { ws: meta.id } });
            }}>Delete table</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Columns({ table, onClose }: { table: TableDef; onClose: () => void }) {
  const run = useAction();
  const [t, setT] = useState(table);
  const [error, setError] = useState('');
  const add = (kind: ColumnKind) => {
    const letter = kind === 'category' ? 'c' : 'n';
    const max = letter === 'c' ? config.categoriesPerTable : config.numbersPerTable;
    const n = t.columns.filter((c) => c.id[0] === letter).length + 1;
    if (n > max) return setError(`A table holds up to ${max} ${letter === 'c' ? 'categories' : 'numbers'}.`);
    setT({ ...t, columns: [...t.columns, { id: `${letter}${n}`, name: '', kind, scale: kind === 'money' ? 2 : 0 }] });
  };
  return (
    <form className='grid gap-4' onSubmit={async (e) => {
      e.preventDefault();
      try {
        await run('table.save', { id: t.id, name: t.name, dateName: t.dateName, columns: t.columns, keyColumn: t.keyColumn, partialDay: t.partialDay }, { quiet: true, done: 'Table saved.' });
        onClose();
      } catch (x) {
        setError((x as Error).message);
      }
    }}>
      <DialogHeader><DialogTitle>Table and columns</DialogTitle><DialogDescription>Rename anything. A column’s type is fixed once it holds data.</DialogDescription></DialogHeader>
      <div className='grid grid-cols-2 gap-3'>
        <div className='grid gap-1.5'><Label htmlFor='t-name'>Table</Label><Input id='t-name' required maxLength={60} value={t.name} onChange={(e) => setT({ ...t, name: e.target.value })} /></div>
        <div className='grid gap-1.5'><Label htmlFor='t-date'>Date column</Label><Input id='t-date' required maxLength={60} value={t.dateName} onChange={(e) => setT({ ...t, dateName: e.target.value })} /></div>
      </div>
      <ul className='grid gap-2'>
        {t.columns.map((c, i) => (
          <li key={c.id} className='grid grid-cols-[1fr_auto] items-center gap-3'>
            <Input required aria-label={`Name of column ${i + 1}`} className='h-8' maxLength={60} value={c.name} onChange={(e) => setT({ ...t, columns: t.columns.map((x) => (x.id === c.id ? { ...x, name: e.target.value } : x)) })} />
            <span className='w-28 text-sm text-muted-foreground'>{kinds[c.kind]}</span>
          </li>
        ))}
      </ul>
      <div className='flex flex-wrap gap-2'>
        <Button type='button' size='sm' variant='outline' onClick={() => add('category')}>Add a category</Button>
        <Button type='button' size='sm' variant='outline' onClick={() => add('number')}>Add a number</Button>
        <Button type='button' size='sm' variant='outline' onClick={() => add('money')}>Add money</Button>
      </div>
      <div className='grid gap-1.5'>
        <Label htmlFor='t-key'>Key</Label>
        <NativeSelect id='t-key' className='w-full' value={t.keyColumn ?? ''} onChange={(e) => setT({ ...t, keyColumn: e.target.value || null })}>
          <NativeSelectOption value=''>None</NativeSelectOption>
          {t.columns.filter((c) => c.kind === 'category').map((c) => <NativeSelectOption key={c.id} value={c.id}>{c.name || 'Unnamed'}</NativeSelectOption>)}
        </NativeSelect>
        <p className='text-sm text-muted-foreground'>The value that tells rows apart when you update by key.</p>
      </div>
      {error && <p role='alert' className='text-destructive'>{error}</p>}
      <DialogFooter><Button>Save table</Button></DialogFooter>
    </form>
  );
}
