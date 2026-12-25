import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useMemo, useState } from 'react';
import { useAction, useCan, useWorkspace, WorkspaceProvider } from '~/client/workspace';
import { categoriesOf, measure } from '~/core/metrics';
import type { Agg, Filter, Metric, Unit } from '~/core/types';
import { newChart } from '~/components/app/chart-form';
import { metricWords } from '~/components/app/metric-words';
import { ChartPlate } from '~/components/chart/plate';
import { AddFilter, FilterChips } from '~/components/filters';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/metrics/$id')({
  head: () => seo({ title: 'Metric, Plotline', noindex: true }),
  component: Page
});

function Page() {
  const { id } = Route.useParams();
  const { meta } = useWorkspace();
  const can = useCan('editor');
  const found = meta.metrics.find((m) => m.id === id);
  if (!can) return <p className='py-16 text-lg'>Viewers can’t change metrics. Ask an owner for the editor role.</p>;
  if (!meta.tables.length) return <p className='py-16 text-lg'>A metric reads a table. <Link to='/dashboard/$ws/upload' params={{ ws: meta.id }} className='text-now underline underline-offset-3'>Upload a CSV first</Link>.</p>;
  if (id !== 'new' && !found) return <p className='py-16 text-lg'>This metric isn’t here. It may have been deleted.</p>;
  return <Editor key={id} metric={found ?? null} />;
}

type Kind = Agg | 'ratio';
function Editor({ metric }: { metric: Metric | null }) {
  const w = useWorkspace();
  const { meta } = w;
  const run = useAction();
  const navigate = useNavigate();
  const d = metric?.def;
  const [name, setName] = useState(metric?.name ?? '');
  const [meaning, setMeaning] = useState(metric?.meaning ?? '');
  const [unit, setUnit] = useState<Unit>(metric?.unit ?? 'number');
  const [up, setUp] = useState(metric?.upIsGood ?? true);
  const [followed, setFollowed] = useState(metric?.followed ?? true);
  const [kind, setKind] = useState<Kind>(d ? (d.kind === 'ratio' ? 'ratio' : d.agg) : 'sum');
  const [tableId, setTableId] = useState(d?.kind === 'base' ? d.tableId : meta.tables[0].id);
  const table = meta.tables.find((t) => t.id === tableId) ?? meta.tables[0];
  const usable = (k: Kind, t = table) => (k === 'distinct' ? categoriesOf(t) : t.columns.filter((c) => c.kind !== 'category'));
  const [column, setColumn] = useState(d?.kind === 'base' ? (d.column ?? '') : (usable('sum')[0]?.id ?? ''));
  const [filters, setFilters] = useState<Filter[]>(d?.kind === 'base' ? d.filters.map((f) => ({ ...f, column: table.columns.find((c) => c.id === f.column)?.name ?? '' })) : []);
  const parts = meta.metrics.filter((m) => m.def.kind === 'base' && m.def.agg !== 'average' && m.id !== metric?.id);
  const [top, setTop] = useState(d?.kind === 'ratio' ? d.top : (parts[0]?.id ?? ''));
  const [bottom, setBottom] = useState(d?.kind === 'ratio' ? d.bottom : (parts[1]?.id ?? ''));
  const [error, setError] = useState('');
  // Money per something is money; anything else starts as a percent.
  const ratioUnit = (a: string, b: string): Unit => {
    const money = (id: string) => meta.metrics.find((m) => m.id === id)?.unit === 'money';
    return money(a) && !money(b) ? 'money' : 'percent';
  };
  const pickKind = (k: Kind, t = table) => {
    setKind(k);
    const list = usable(k, t);
    const now = list.find((c) => c.id === column) ?? list[0];
    setColumn(now?.id ?? '');
    setUnit(k === 'ratio' ? ratioUnit(top, bottom) : now?.kind === 'money' && (k === 'sum' || k === 'average') ? 'money' : 'number');
  };
  const draft: Metric = useMemo(
    () => ({
      id: metric?.id ?? 'draft', name: name || 'New metric', meaning, unit, upIsGood: up, followed, position: metric?.position ?? 999,
      def: kind === 'ratio' ? { kind: 'ratio', top, bottom } : {
        kind: 'base', tableId: table.id, agg: kind, column: kind === 'count' ? null : column,
        filters: filters.flatMap((f) => {
          const c = categoriesOf(table).find((x) => x.name.toLowerCase() === f.column.toLowerCase());
          return c ? [{ ...f, column: c.id }] : [];
        })
      }
    }),
    [metric, name, meaning, unit, up, followed, kind, top, bottom, table, column, filters]
  );
  // The preview reads the draft as if it were saved.
  const preview = useMemo(() => {
    const next = { ...meta, metrics: [...meta.metrics.filter((m) => m.id !== draft.id), draft] };
    const store = {
      mode: w.store.mode, call: w.store.call.bind(w.store),
      ask: async (a: Parameters<typeof w.store.ask>[0]) => {
        const { askMeasure, askQueries } = await import('~/client/ask');
        const m = askMeasure(next, a);
        const answers = 'query' in w.store ? (w.store as unknown as { query: (q: unknown) => never[] }).query(askQueries(m, a)) : await w.store.call('query', { queries: askQueries(m, a) });
        return { measure: m, top: answers[0], bottom: answers[1] ?? null };
      }
    };
    return { ...w, meta: next, filters: [], store: store as typeof w.store };
  }, [meta, draft, w]);
  const valid = measure(preview.meta, draft) !== null;
  const save = async () => {
    const { id: _, position, ...fields } = draft;
    try {
      const r = await run('metric.save', { ...fields, name, id: metric?.id, ...(metric ? { position } : {}) }, { quiet: true, done: metric ? 'Metric saved.' : 'Metric added to the overview.' });
      if (r) await navigate(metric ? { to: '/dashboard/$ws/data', params: { ws: meta.id }, search: { tab: 'metrics' } } : { to: '/dashboard/$ws', params: { ws: meta.id }, search: { m: r.id } });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <div className='pb-10'>
      <p className='eyebrow'><Link to='/dashboard/$ws/data' params={{ ws: meta.id }} search={{ tab: 'metrics' }} className='underline underline-offset-3'>Metrics</Link></p>
      <h1 className='text-3xl leading-10 font-semibold'>{metric ? 'Edit metric' : 'New metric'}</h1>
      <div className='mt-6 grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]'>
        <form className='grid content-start gap-5' onSubmit={(e) => (e.preventDefault(), void save())}>
          <Row label='Name' id='m-name'><Input id='m-name' required maxLength={60} value={name} onChange={(e) => (setName(e.target.value), setError(''))} /></Row>
          <Row label='What it means, in 1 line' id='m-meaning'><Input id='m-meaning' maxLength={200} value={meaning} onChange={(e) => setMeaning(e.target.value)} /></Row>
          <Row label='Computed as' id='m-kind'>
            <NativeSelect id='m-kind' className='w-full' value={kind} onChange={(e) => pickKind(e.target.value as Kind)}>
              <NativeSelectOption value='sum'>Sum of a number</NativeSelectOption>
              <NativeSelectOption value='count'>Count of rows</NativeSelectOption>
              <NativeSelectOption value='average'>Average of a number</NativeSelectOption>
              <NativeSelectOption value='distinct'>Count of different values</NativeSelectOption>
              <NativeSelectOption value='ratio' disabled={parts.length < 2}>Ratio of 2 metrics</NativeSelectOption>
            </NativeSelect>
          </Row>
          {kind === 'ratio' ? (
            <div className='grid gap-3 border-l-2 border-foreground pl-4'>
              <Row label='Divide' id='m-top'><Pick id='m-top' value={top} onChange={(v) => (setTop(v), setUnit(ratioUnit(v, bottom)))} list={parts} /></Row>
              <Row label='By' id='m-bottom'><Pick id='m-bottom' value={bottom} onChange={(v) => (setBottom(v), setUnit(ratioUnit(top, v)))} list={parts} /></Row>
              <p className='text-sm text-muted-foreground'>Totals are divided, not daily ratios averaged, so a busy day counts for more than a quiet one.</p>
            </div>
          ) : (
            <div className='grid gap-3 border-l-2 border-foreground pl-4'>
              <Row label='Table' id='m-table'>
                <NativeSelect id='m-table' className='w-full' value={table.id} onChange={(e) => {
                  setTableId(e.target.value);
                  setFilters([]);
                  pickKind(kind, meta.tables.find((t) => t.id === e.target.value));
                }}>{meta.tables.map((t) => <NativeSelectOption key={t.id} value={t.id}>{t.name}</NativeSelectOption>)}</NativeSelect>
              </Row>
              {kind !== 'count' && (
                <Row label='Column' id='m-column'>
                  <NativeSelect id='m-column' className='w-full' value={column} onChange={(e) => {
                    setColumn(e.target.value);
                    if (kind !== 'distinct') setUnit(table.columns.find((c) => c.id === e.target.value)?.kind === 'money' ? 'money' : 'number');
                  }}>{usable(kind).map((c) => <NativeSelectOption key={c.id} value={c.id}>{c.name}</NativeSelectOption>)}</NativeSelect>
                </Row>
              )}
              <div className='flex flex-wrap items-center gap-2'>
                <FilterChips filters={filters} onChange={setFilters} label='Only where' />
                <AddFilter filters={filters} onChange={setFilters} tables={[table.id]} label='Only some rows' />
              </div>
            </div>
          )}
          <div className='grid grid-cols-2 gap-4'>
            <Row label='Unit' id='m-unit'>
              <NativeSelect id='m-unit' className='w-full' value={unit} onChange={(e) => setUnit(e.target.value as Unit)}>
                <NativeSelectOption value='number'>Number</NativeSelectOption>
                <NativeSelectOption value='money'>Dollars</NativeSelectOption>
                <NativeSelectOption value='percent'>Percent</NativeSelectOption>
              </NativeSelect>
            </Row>
            <Row label='Better when it is' id='m-up'>
              <NativeSelect id='m-up' className='w-full' value={up ? 'up' : 'down'} onChange={(e) => setUp(e.target.value === 'up')}>
                <NativeSelectOption value='up'>Higher</NativeSelectOption>
                <NativeSelectOption value='down'>Lower</NativeSelectOption>
              </NativeSelect>
            </Row>
          </div>
          <label className='flex items-center gap-2'><Checkbox checked={followed} onCheckedChange={(v) => setFollowed(v === true)} /> Show it on the overview</label>
          {error && <p role='alert' className='text-destructive'>{error}</p>}
          <div className='flex gap-2'>
            <Button disabled={!valid}>{metric ? 'Save metric' : 'Add metric'}</Button>
            {metric && <Button type='button' variant='ghost' className='text-destructive' onClick={async () => {
              if (await run('metric.delete', { id: metric.id }, { done: 'Metric deleted.' })) await navigate({ to: '/dashboard/$ws/data', params: { ws: meta.id }, search: { tab: 'metrics' } });
            }}>Delete metric</Button>}
          </div>
        </form>
        <section aria-label='Preview'>
          <p className='eyebrow mb-3'>{valid ? metricWords(preview.meta, draft) : 'Choose a column to see a preview.'}</p>
          {valid && <WorkspaceProvider value={preview}><ChartPlate chart={newChart({ id: 'draft', metricIds: [draft.id], title: draft.name, type: 'line' })} heading='h2' height={320} /></WorkspaceProvider>}
        </section>
      </div>
    </div>
  );
}
const Row = ({ label, id, children }: { label: string; id: string; children: React.ReactNode }) => <div className='grid gap-1.5'><Label htmlFor={id}>{label}</Label>{children}</div>;
const Pick = ({ id, value, onChange, list }: { id: string; value: string; onChange: (v: string) => void; list: Metric[] }) => (
  <NativeSelect id={id} className='w-full' value={value} onChange={(e) => onChange(e.target.value)}>{list.map((m) => <NativeSelectOption key={m.id} value={m.id}>{m.name}</NativeSelectOption>)}</NativeSelect>
);
