import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { z } from 'zod';
import { config } from '~/config';
import { CsvReader } from '~/client/csv';
import { passing, uploadFile, useAnyUpload, type Sent } from '~/client/uploads';
import type { Checked, Parsed } from '~/client/csv.worker';
import { useAction, useCan, useWorkspace } from '~/client/workspace';
import type { DateOrder, FieldMap } from '~/core/csv';
import { downloadCsv } from '~/components/chart/export';
import { count } from '~/core/format';
import type { Column, ColumnKind } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { cn } from '~/lib/utils';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/upload')({
  validateSearch: z.object({ table: z.string().optional().catch(undefined) }),
  head: () => seo({ title: 'Upload a CSV, Plotline', noindex: true }),
  component: Upload
});

type Good = Extract<Parsed, { ok: true }>;
/** What a CSV column becomes: the date, a new column, a slot, or nothing. */
type Role = 'date' | 'skip' | ColumnKind | `slot:${string}`;
type Field = { name: string; role: Role; scale: number };
const kindNames: Record<string, string> = { date: 'Date', category: 'Category', number: 'Whole number', decimal: 'Decimal number', money: 'Money', skip: 'Leave out' };

function Upload() {
  const { meta } = useWorkspace();
  const can = useCan('editor');
  const reader = useRef<CsvReader | null>(null);
  const [file, setFile] = useState<{ file: File; parsed: Good } | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  useEffect(() => () => reader.current?.close(), []);
  if (!can) return <p className='py-16 text-lg'>Viewers can’t add data. Ask an owner for the editor role.</p>;
  const read = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    setFile(null);
    setBusy(true);
    try {
      reader.current ??= new CsvReader();
      const parsed = await reader.current.parse(f, meta.timeZone);
      if (parsed.ok) setFile({ file: f, parsed });
      else setError(parsed.message);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className='max-w-5xl pb-10'>
      <p className='eyebrow'><Link to='/dashboard/$ws/data' params={{ ws: meta.id }} className='underline underline-offset-3'>Data</Link></p>
      <h1 className='text-3xl leading-10 font-semibold'>Upload a CSV</h1>
      <label
        className={cn('mt-6 flex flex-col items-start gap-1 border border-dashed border-input p-6 hover:border-foreground has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring', over && 'border-solid border-now bg-wash')}
        onDragOver={(e) => (e.preventDefault(), setOver(true))}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => (e.preventDefault(), setOver(false), void read(e.dataTransfer.files[0]))}
      >
        <span className='text-lg font-medium'>{busy ? 'Reading…' : file ? file.file.name : 'Choose a file, or drop one here'}</span>
        <span className='text-muted-foreground'>{file ? `${count(file.parsed.count, 'row')}. Choose another file to start over.` : `1 date column, up to ${config.categoriesPerTable} categories, and up to ${config.numbersPerTable} numbers. It is read in this browser first.`}</span>
        <input type='file' accept='.csv,.tsv,.txt,text/csv' className='sr-only' aria-label='CSV file' onChange={(e) => (void read(e.target.files?.[0]), (e.target.value = ''))} />
      </label>
      {error && <p role='alert' className='mt-3 text-destructive'>{error}</p>}
      {file && <Mapping key={file.file.name + file.parsed.count} reader={reader.current!} file={file.file} parsed={file.parsed} />}
    </div>
  );
}

function Mapping({ reader, file, parsed }: { reader: CsvReader; file: File; parsed: Good }) {
  const { name } = file;
  const { meta, store, refresh } = useWorkspace();
  const run = useAction();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const [target, setTarget] = useState(meta.tables.some((t) => t.id === search.table) ? search.table! : meta.tables.length >= config.tablesPerWorkspace ? meta.tables[0].id : 'new');
  const table = meta.tables.find((t) => t.id === target);
  const [tableName, setTableName] = useState(name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/^./, (c) => c.toUpperCase()).slice(0, 60));
  const [mode, setMode] = useState<'add' | 'replace' | 'update'>('add');
  const [order, setOrder] = useState<DateOrder>(parsed.order);
  const [key, setKey] = useState<string>('');
  const start = (id: string): Field[] => {
    const t = meta.tables.find((x) => x.id === id);
    if (!t) return parsed.guesses.map((g) => ({ name: g.name.slice(0, 60), role: g.role, scale: g.scale }));
    const same = (n: string) => t.columns.find((c) => c.name.toLowerCase() === n.toLowerCase());
    return parsed.guesses.map((g) => {
      const c = same(g.name);
      return { name: g.name, role: c ? (`slot:${c.id}` as const) : g.role === 'date' ? 'date' : 'skip', scale: c?.scale ?? 0 };
    });
  };
  const [fields, setFields] = useState<Field[]>(() => start(target));
  const [checked, setChecked] = useState<Checked | null>(null);
  const [busy, setBusy] = useState(false);
  const [before, setBefore] = useState<Sent | null>(null);
  /** Its rows so far are kept, so pressing the button again carries on. */
  const [stopped, setStopped] = useState(false);
  const here = useRef(true);
  useEffect(() => ((here.current = true), () => void (here.current = false)), []);
  const progress = useAnyUpload(meta.id, name);
  const [error, setError] = useState('');

  // Slots, in the order they appear in the file.
  const plan = useMemo(() => {
    const date = fields.findIndex((f) => f.role === 'date');
    let c = 0;
    let n = 0;
    const at = new Map<number, Column>();
    if (table) fields.forEach((f, i) => f.role.startsWith('slot:') && at.set(i, table.columns.find((x) => x.id === f.role.slice(5))!));
    else fields.forEach((f, i) => {
      if (f.role === 'date' || f.role === 'skip') return;
      const kind = f.role as ColumnKind;
      at.set(i, { id: kind === 'category' ? `c${++c}` : `n${++n}`, name: f.name.trim() || `Column ${i + 1}`, kind, scale: kind === 'money' ? 2 : kind === 'decimal' ? Math.max(1, f.scale) : 0 });
    });
    const columns = table ? table.columns : [...at.values()];
    const from = (id: string) => [...at].find(([, x]) => x.id === id)?.[0] ?? -1;
    const keyId = table ? (table.keyColumn ?? key) : key;
    const cats = columns.filter((x) => x.kind === 'category');
    const needsKey = Boolean(keyId) && (!table || mode === 'update');
    const map: FieldMap = {
      date, c: cats.map((x) => from(x.id)), n: columns.filter((x) => x.kind !== 'category').map((x) => ({ index: from(x.id), scale: x.scale })),
      key: needsKey ? cats.findIndex((x) => x.id === keyId) : null
    };
    const twice = [...at.values()].some((x, i, l) => l.findIndex((y) => y.id === x.id || y.name.toLowerCase() === x.name.toLowerCase()) !== i);
    const problem =
      date < 0 ? 'Choose the column that holds the date.'
      : fields.filter((f) => f.role === 'date').length > 1 ? 'Only 1 column can be the date.'
      : !at.size ? 'Keep at least 1 category or number.'
      : c > config.categoriesPerTable ? `A table holds up to ${config.categoriesPerTable} categories. Leave some out.`
      : n > config.numbersPerTable ? `A table holds up to ${config.numbersPerTable} numbers. Leave some out.`
      : twice ? 'Two columns go to the same place. Rename one or leave it out.'
      : mode === 'update' && table && !keyId ? 'Choose the key that tells rows apart.'
      : mode === 'update' && table && from(keyId) < 0 ? 'This file has no column for the key.'
      : '';
    return { map, columns, keyId, mapped: [...at.values()].map((x) => x.id), problem, cats };
  }, [fields, table, key, mode]);

  const mapKey = JSON.stringify([plan.map, order, plan.problem]);
  useEffect(() => {
    if (plan.problem) return setChecked(null);
    setBefore(null);
    let on = true;
    const id = setTimeout(() => void reader.check({ map: plan.map, zone: meta.timeZone, order }).then((c) => on && setChecked(c)), 120);
    return () => ((on = false), clearTimeout(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapKey, reader, meta.timeZone]);

  const send = async (again = false) => {
    if (!checked) return;
    setError('');
    setBefore(null);
    setBusy(true);
    try {
      const update = table && mode === 'update';
      const words = `${count(checked.count, 'row')} ${update ? 'updated or added' : 'added'}.`;
      if (update && !table.keyColumn) await store.call('table.save', { ...table, keyColumn: key });
      const sent = await uploadFile(store, meta.id, {
        place: location.pathname, file, reader, plan: { map: plan.map, zone: meta.timeZone, order },
        begin: {
          ...(table ? { tableId: table.id } : { table: { name: tableName.trim(), dateName: parsed.guesses[plan.map.date].name.slice(0, 60), columns: plan.columns, keyColumn: key || null } }),
          mode: table ? mode : 'add', fileName: name.slice(0, 200), mapped: plan.mapped, skipped: checked.bad, again
        }
      });
      if (sent.state === 'before') return setBefore(sent);
      await refresh('data');
      if (here.current) await navigate({ to: '/dashboard/$ws/tables/$id', params: { ws: meta.id, id: sent.tableId } });
      toast(words, { action: { label: 'Undo', onClick: () => void run('import.undo', { id: sent.id }, { done: 'Upload undone.' }) } });
    } catch (e) {
      setError((e as Error).message);
      setStopped(store.mode === 'live' && passing(e));
      await refresh('all').catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const set = (i: number, o: Partial<Field>) => setFields(fields.map((f, k) => (k === i ? { ...f, ...o } : f)));
  return (
    <div className='mt-8 space-y-10'>
      <section>
        <h2 className='border-b border-foreground pb-1.5 text-lg font-semibold'>Where it goes</h2>
        <div className='mt-4 grid gap-4 sm:grid-cols-3'>
          <div className='grid content-start gap-1.5'>
            <Label htmlFor='u-table'>Table</Label>
            <NativeSelect id='u-table' className='w-full' value={target} onChange={(e) => (setTarget(e.target.value), setFields(start(e.target.value)), setKey(''), setMode('add'))}>
              <NativeSelectOption value='new' disabled={meta.tables.length >= config.tablesPerWorkspace}>A new table</NativeSelectOption>
              {meta.tables.map((t) => <NativeSelectOption key={t.id} value={t.id}>{t.name}</NativeSelectOption>)}
            </NativeSelect>
          </div>
          {!table ? (
            <div className='grid content-start gap-1.5'>
              <Label htmlFor='u-name'>Table name</Label>
              <Input id='u-name' maxLength={60} value={tableName} onChange={(e) => setTableName(e.target.value)} />
            </div>
          ) : (
            <div className='grid content-start gap-1.5'>
              <Label htmlFor='u-mode'>What to do</Label>
              <NativeSelect id='u-mode' className='w-full' value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
                <NativeSelectOption value='add'>Add these rows</NativeSelectOption>
                <NativeSelectOption value='replace'>Replace every row</NativeSelectOption>
                <NativeSelectOption value='update'>Update rows by key</NativeSelectOption>
              </NativeSelect>
              <p className='text-sm text-muted-foreground'>{mode === 'add' ? 'Rows already there stay as they are.' : mode === 'replace' ? `All ${count(table.rows, 'row')} are swapped for this file.` : 'Rows with the same key are replaced, and new keys are added. Columns this file leaves out keep their values.'}</p>
            </div>
          )}
          {(!table || (mode === 'update' && !table.keyColumn)) && plan.cats.length > 0 && (
            <div className='grid content-start gap-1.5'>
              <Label htmlFor='u-key'>Key {!table && '(optional)'}</Label>
              <NativeSelect id='u-key' className='w-full' value={key} onChange={(e) => setKey(e.target.value)}>
                <NativeSelectOption value=''>None</NativeSelectOption>
                {plan.cats.map((c) => <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>)}
              </NativeSelect>
              <p className='text-sm text-muted-foreground'>A value no 2 rows share, such as an order number.</p>
            </div>
          )}
        </div>
      </section>

      <section>
        <h2 className='border-b border-foreground pb-1.5 text-lg font-semibold'>Columns</h2>
        <div className='overflow-x-auto' tabIndex={0} role='region' aria-label='Columns and a preview'>
          <table className='figures w-full min-w-[44rem] text-[0.9375rem]'>
            <thead><tr className='border-b text-left font-narrow text-sm text-muted-foreground'><th className='py-1.5 font-medium'>In the file</th><th className='px-3 font-medium'>{table ? 'Goes to' : 'Type'}</th>{!table && <th className='px-3 font-medium'>Name</th>}<th className='px-3 font-medium'>First values</th></tr></thead>
            <tbody>
              {fields.map((f, i) => (
                <tr key={i} className={cn('border-b', f.role === 'skip' && 'text-muted-foreground')}>
                  <th scope='row' className='max-w-52 truncate py-2 text-left font-medium'>{parsed.guesses[i].name}</th>
                  <td className='px-3'>
                    <NativeSelect size='sm' aria-label={`Type of ${parsed.guesses[i].name}`} className='w-44' value={f.role} onChange={(e) => set(i, { role: e.target.value as Role })}>
                      {table ? (
                        <>
                          <NativeSelectOption value='date'>{table.dateName} (date)</NativeSelectOption>
                          {table.columns.map((c) => <NativeSelectOption key={c.id} value={`slot:${c.id}`}>{c.name}</NativeSelectOption>)}
                          <NativeSelectOption value='skip'>Leave out</NativeSelectOption>
                        </>
                      ) : Object.entries(kindNames).map(([k, n]) => <NativeSelectOption key={k} value={k}>{n}</NativeSelectOption>)}
                    </NativeSelect>
                    {f.role === 'date' && parsed.preview.some((r) => /^\s*\d{1,2}[/.-]/.test(r[i] ?? '')) && (
                      <NativeSelect size='sm' aria-label='Order of day and month' className='my-1 w-52' value={order} onChange={(e) => setOrder(e.target.value as DateOrder)}>
                        <NativeSelectOption value='mdy'>Month first, 5/14/2026</NativeSelectOption>
                        <NativeSelectOption value='dmy'>Day first, 14/5/2026</NativeSelectOption>
                      </NativeSelect>
                    )}
                  </td>
                  {!table && <td className='px-3'>{f.role !== 'skip' && f.role !== 'date' && <Input aria-label={`Name for ${parsed.guesses[i].name}`} className='h-8 w-44' maxLength={60} value={f.name} onChange={(e) => set(i, { name: e.target.value })} />}</td>}
                  <td className='max-w-xs truncate px-3'>{parsed.preview.slice(0, 4).map((r) => r[i]).filter(Boolean).join('  ·  ')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-live='polite'>
        <h2 className='border-b border-foreground pb-1.5 text-lg font-semibold'>Check</h2>
        {plan.problem ? <p className='mt-3 text-destructive'>{plan.problem}</p> : !checked ? <p className='mt-3 text-muted-foreground'>Checking every row…</p> : (
          <div className='mt-3 space-y-3'>
            <p className='text-lg' data-testid='check'>
              {count(checked.count, 'row')} ready{checked.bad > 0 && <span className='text-destructive'>, {count(checked.bad, 'row')} with a problem will be left out</span>}.
            </p>
            {checked.errors.length > 0 && (
              <>
                <ul className='max-h-64 divide-y overflow-y-auto border-y' tabIndex={0} aria-label='Problems by line'>
                  {checked.errors.slice(0, 100).map((e, i) => (
                    <li key={i} className='grid grid-cols-[5rem_1fr] gap-3 py-1.5'>
                      <span className='figures text-muted-foreground'>Line {e.line.toLocaleString('en-US')}</span>
                      <span>{e.column && <b className='font-medium'>{e.column} </b>}{e.value && `“${e.value}” `}{e.problem}</span>
                    </li>
                  ))}
                </ul>
                <Button variant='outline' size='sm' onClick={() => downloadCsv('problems.csv', [['Line', 'Column', 'Value', 'Problem'], ...checked.errors.map((e) => [e.line, e.column, e.value, e.problem])])}>Save the list of problems</Button>
              </>
            )}
          </div>
        )}
        {error && <p role='alert' className='mt-3 text-destructive'>{error} {stopped ? 'The rows that arrived are kept. Upload again to carry on.' : 'Nothing was changed.'}</p>}
        {before && (
          <div role='alert' className='mt-3 border-l-2 border-foreground pl-3'>
            <p>These exact rows were already added on {new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: meta.timeZone }).format(before.at)}. Nothing was added now.</p>
            <Button variant='outline' size='sm' className='mt-2' onClick={() => void send(true)}>Add them a second time</Button>
          </div>
        )}
        <div className='mt-6 flex items-center gap-4'>
          <Button size='lg' disabled={Boolean(plan.problem) || !checked?.count || busy || (!table && !tableName.trim())} onClick={() => void send()}>
            {busy ? <span className='figures'>Uploading, {Math.round((progress ?? 0) * 100)}%</span> : table && mode === 'replace' ? `Replace with ${count(checked?.count ?? 0, 'row')}` : `Upload ${count(checked?.count ?? 0, 'row')}`}
          </Button>
          <p className='text-sm text-muted-foreground'>You can undo this for {config.undoHours} hours.</p>
        </div>
      </section>
    </div>
  );
}
