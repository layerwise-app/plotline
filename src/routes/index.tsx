import { createFileRoute, Link } from '@tanstack/react-router';
import { useEffect, useMemo, useState } from 'react';
import { landing, landingMeta, LandingStore, loadEngine } from '~/client/landing';
import { TimeProvider, TimeStore } from '~/client/time';
import { WorkspaceProvider } from '~/client/workspace';
import { config } from '~/config';
import { isoDay, showDay, showRange } from '~/core/dates';
import { show, showPercentChange } from '~/core/format';
import type { Chart, Filter } from '~/core/types';
import { unusualRule } from '~/core/unusual';
import { Badge, Mark } from '~/components/app/logo';
import { Photo } from '~/components/app/photo';
import { ThemeButton } from '~/components/app/shell';
import { ChartPlate } from '~/components/chart/plate';
import { PanelHost, PanelProvider, usePanel } from '~/components/panel';
import { Ruler } from '~/components/ruler';
import { Button } from '~/components/ui/button';
import type { Plate } from '~/sample/landing';
import { company, events, routes } from '~/sample/skerry-line';
import { site, siteUrl } from '~/lib/site';
import { cn } from '~/lib/utils';
import { seo } from '~/utils/seo';

const { week } = landing;
const fell = week.now < week.then;

export const Route = createFileRoute('/')({
  head: () =>
    seo({
      title: 'Plotline: see what changed in your numbers',
      description: site.description,
      path: '/',
      jsonLd: {
        '@context': 'https://schema.org',
        '@type': 'WebApplication',
        name: site.name,
        description: site.description,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Any',
        browserRequirements: 'Requires JavaScript',
        url: siteUrl('/')
      }
    }),
  component: Home
});

function Home() {
  return (
    <div className='border-t-3 border-foreground'>
      <a href='#content' className='sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-background focus:p-2'>Skip to content</a>
      <header className='mx-auto flex h-16 max-w-[1520px] items-center gap-1 px-4 sm:gap-2 sm:px-8'>
        <span className='flex items-center gap-2 text-lg font-semibold'><Mark size={28} /> Plotline</span>
        <span className='grow' />
        <ThemeButton />
        <Button variant='ghost' asChild><Link to='/sign-in'>Sign in</Link></Button>
        <Button asChild><Link to='/try'>Try it</Link></Button>
      </header>
      <main id='content'>
        <Hero />
        <Plates />
        <Meeting />
        <Yours />
      </main>
      <footer className='mx-auto flex max-w-[1520px] flex-wrap items-center gap-x-8 gap-y-5 border-t border-foreground px-4 py-8 sm:px-8'>
        <span className='flex items-center gap-2 font-semibold'><Mark size={24} /> Plotline</span>
        <p className='text-sm text-muted-foreground'>{company.name} is fictional. So are its harbors, boats, and storm.</p>
        <span className='sm:ml-auto'><Badge /></span>
      </footer>
    </div>
  );
}

/* ---------- The working product ---------- */

const chart: Chart = { id: 'landing', title: 'Revenue', type: 'line', metricIds: ['revenue'], split: null, filters: [], grain: 'auto', w: 6, h: 2 };

function Hero() {
  const [filters, setFilters] = useState<Filter[]>([]);
  const store = useMemo(() => new LandingStore(), []);
  const time = useMemo(() => {
    const t = landingMeta.tables[0];
    return new TimeStore({ first: t.firstDay!, last: t.lastDay!, range: { from: week.range.to - 41, to: week.range.to }, compare: { kind: 'year' }, grain: 'auto' });
  }, []);
  const value = useMemo(() => ({ store, meta: landingMeta, version: 1, refresh: async () => {}, filters, setFilters, allowed: null }), [store, filters]);
  // The rows are generated once the page is quiet, so the first click is instant.
  useEffect(() => {
    const go = () => void loadEngine();
    if (typeof requestIdleCallback === 'undefined') {
      const id = setTimeout(go, 1500);
      return () => clearTimeout(id);
    }
    const id = requestIdleCallback(go, { timeout: 3000 });
    return () => cancelIdleCallback(id);
  }, []);
  return (
    <WorkspaceProvider value={value}>
      <TimeProvider store={time}><PanelProvider><Demo /></PanelProvider></TimeProvider>
    </WorkspaceProvider>
  );
}

function Demo() {
  const { stack, open } = usePanel();
  const on = stack.length > 0;
  return (
    <section className='mx-auto max-w-[1520px] px-4 pt-6 sm:px-8 sm:pt-10'>
      <div className='grid items-end gap-x-12 gap-y-4 lg:grid-cols-[minmax(0,8fr)_minmax(0,5fr)]'>
        <div>
        <p className='figures mb-1 text-lg'><b className='font-medium'>{showRange(week.range)}</b> <span className='text-muted-foreground'>against the week before</span></p>
        <h1 className='max-w-4xl text-[2.125rem] leading-[2.5rem] font-semibold sm:text-[3.25rem] sm:leading-[3.625rem]'>
          Revenue {fell ? 'fell' : 'rose'} {showPercentChange(week.now, week.then).slice(1)} last week.{' '}
          <button className='opens text-left text-now decoration-2 decoration-solid underline-offset-[0.14em]' onClick={() => open({ type: 'explain', metricId: 'revenue', range: week.range, filters: [], compare: { kind: 'previous' } })}>Click the {fell ? 'drop' : 'rise'}</button> to see where.
        </h1>
        </div>
        <div>
          <p className='max-w-xl text-lg leading-7 text-muted-foreground'>Plotline is an analytics dashboard for small teams. It shows what changed in your numbers, when, and which part of the business accounts for it. This one belongs to {landingMeta.name}, a ferry company we made up.</p>
          <div className='mt-4 flex flex-wrap gap-2'>
            <Button size='lg' asChild><Link to='/try'>Try the whole app</Link></Button>
            <Button size='lg' variant='outline' asChild><Link to='/sign-up'>Create an account</Link></Button>
          </div>
        </div>
      </div>
      <div className={cn('mt-8 grid gap-x-6 border-t border-foreground pt-4', on && 'lg:grid-cols-[minmax(0,1fr)_26rem]')}>
        <div className='min-w-0'>
          <ChartPlate chart={chart} heading='h2' height={400} dated />
          <p className='eyebrow mt-1 mb-4'>Click a point, or drag across any dip or peak. On a phone, drag to read values, then tap Explain.</p>
          <Ruler metricId='revenue' inline />
          <p className='eyebrow py-2'>Drag the blue window to move through 18 months. The chart, the gray line, and the numbers follow it.</p>
        </div>
        <PanelHost inline />
      </div>
    </section>
  );
}

/* ---------- The events hidden in the sample ---------- */

function Plates() {
  const rows = landing.tables.reduce((a, t) => a + t.rows, 0);
  return (
    <section className='mt-16 sm:mt-24'>
      <Photo name='crossing' className='h-[16rem] w-full object-cover object-[36%_70%] sm:h-[28rem]' sizes='100vw' />
      <p className='eyebrow mx-auto max-w-[1520px] px-4 pt-2 sm:px-8'>A 2-car ferry in Scotland, 1934. Photo by Willem van de Poll.</p>
      <div className='mx-auto grid max-w-[1520px] gap-x-12 gap-y-8 px-4 pt-10 sm:px-8 lg:grid-cols-[minmax(0,4fr)_minmax(0,9fr)]'>
        <div className='lg:sticky lg:top-8 lg:self-start'>
          <h2 className='text-3xl leading-10 font-semibold sm:text-4xl sm:leading-11'>{landing.plates.length} things happened to {landingMeta.name}</h2>
          <p className='mt-3 max-w-md text-lg leading-7 text-muted-foreground'>Each left a trace in {rows.toLocaleString('en-US')} rows of bookings, sailings, and site visits. Open one and click the marked days.</p>
          <p className='mt-3 max-w-md text-muted-foreground'>The sentences are arithmetic, not AI. Plotline compares, splits, and ranks, and the parts always add up to the whole.</p>
        </div>
        <ol className='border-t border-foreground'>
          {landing.plates.map((p) => (
            <li key={p.key} className='relative grid items-center gap-x-8 gap-y-3 border-b py-5 hover:bg-wash sm:grid-cols-[1fr_17rem]'>
              <div>
                <p className='eyebrow'>{showRange(p.range)}</p>
                <h3 className='text-xl font-semibold'>
                  <Link to='/dashboard/$ws' params={{ ws: 'try' }} search={{ m: p.metric, from: isoDay(p.view.from), to: isoDay(p.view.to), vs: 'previous' }} className='after:absolute after:inset-0'>{p.title}</Link>
                </h3>
                <p className='mt-1 max-w-xl'>{p.words}</p>
              </div>
              <Small plate={p} />
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

function Small({ plate: p }: { plate: Plate }) {
  const [w, h] = [272, 72];
  const list = p.values.filter((v): v is number => v !== null);
  const max = Math.max(...list);
  const low = Math.min(...list);
  const min = Math.max(0, low - (max - low) * 0.4);
  const n = p.values.length;
  const x = (i: number) => ((i + 0.5) / n) * w;
  const y = (v: number) => h - 2 - ((v - min) / (max - min || 1)) * (h - 8);
  const [a, b] = [p.range.from - p.view.from, p.range.to - p.view.from + 1];
  const metric = landingMeta.metrics.find((m) => m.id === p.metric)!;
  let pen = false;
  const d = p.values.map((v, i) => {
    if (v === null) return ((pen = false), '');
    const s = `${pen ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
    return s;
  }).join('');
  return (
    <svg viewBox={`0 0 ${w} ${h + 16}`} className='plot block w-full max-w-sm' role='img' aria-label={`${metric.name} by day, ${showRange(p.view)}, between ${show(low, metric.unit)} and ${show(max, metric.unit)}`}>
      <rect x={(a / n) * w} width={((b - a) / n) * w} height={h} fill='var(--wash)' />
      <line x1={0} x2={w} y1={h} y2={h} stroke='var(--foreground)' />
      <path d={d} fill='none' stroke='var(--now)' strokeWidth={1.75} strokeLinejoin='round' />
      <text x={0} y={h + 14}>{showDay(p.view.from, 'short')}</text>
      <text x={w} y={h + 14} textAnchor='end'>{showDay(p.view.to, 'short')}</text>
    </svg>
  );
}

/* ---------- A weekly meeting ---------- */

function Meeting() {
  return (
    <section className='mx-auto mt-20 grid max-w-[1520px] gap-x-12 gap-y-8 px-4 sm:mt-28 sm:px-8 lg:grid-cols-2'>
      <Photo name='loading' className='aspect-[4/3] w-full object-cover object-bottom' sizes='(min-width: 1024px) 50vw, 100vw' />
      <div className='self-center lg:pr-12'>
        <h2 className='text-3xl leading-10 font-semibold sm:text-4xl sm:leading-11'>Made for Monday morning</h2>
        <dl className='mt-6 border-t border-foreground'>
          {[
            ['Every number opens', 'Click one to see its formula, its filters, and the rows it was added up from.'],
            ['Notes sit on the timeline', `Pin “${events.storm.name}” to ${Object.keys(events.storm.canceled).length} days once, and it shows on every chart that covers them.`],
            ['Present steps through it', 'One chart at a time, full screen, with the arrow keys. Then send the link, with a password if you like.'],
            ['Unusual days are marked', unusualRule.join(' ')]
          ].map(([t, d]) => (
            <div key={t} className='border-b py-4'>
              <dt className='text-lg font-semibold'>{t}</dt>
              <dd className='mt-0.5 text-muted-foreground'>{d}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/* ---------- Your own numbers ---------- */

const curl = `curl -X POST https://your-plotline/api/rows \\
  -H 'Authorization: Bearer YOUR_KEY' \\
  -H 'Content-Type: application/json' \\
  -d '{
    "table": "Bookings",
    "batch": "2026-10-18",
    "rows": [{
      "Travel date": "2026-10-18",
      "Route": "${routes[0].name}",
      "Passengers": 4,
      "Revenue": "90.00"
    }]
  }'`;

function Yours() {
  return (
    <section className='mx-auto mt-20 max-w-[1520px] px-4 pb-20 sm:mt-28 sm:px-8 sm:pb-28'>
      <h2 className='max-w-3xl text-3xl leading-10 font-semibold sm:text-4xl sm:leading-11'>Your numbers go in 2 ways</h2>
      <div className='mt-6 grid gap-x-12 gap-y-10 border-t border-foreground pt-6 lg:grid-cols-2'>
        <div className='min-w-0'>
          <h3 className='text-xl font-semibold'>Upload a CSV</h3>
          <p className='mt-1 max-w-xl text-muted-foreground'>1 date column, up to {config.categoriesPerTable} categories, and up to {config.numbersPerTable} numbers. Plotline guesses the types, checks every row before anything is saved, and can undo an upload for {config.undoHours} hours.</p>
          <div className='mt-4 overflow-x-auto' tabIndex={0} role='region' aria-label='An example file'>
            <table className='figures w-full min-w-[30rem] text-[0.9375rem]'>
              <thead><tr className='border-b border-foreground text-left font-narrow text-sm'><th className='py-1.5 font-medium'>Travel date</th><th className='font-medium'>Route</th><th className='text-right font-medium'>Passengers</th><th className='text-right font-medium'>Revenue</th></tr></thead>
              <tbody>
                {[['Oct 16, 2026', routes[0].name, '212', '$9,480.50'], ['Oct 17, 2026', routes[0].name, '231', '$10,214.00'], ['Oct 18, 2026', routes[3].name, '88', '$2,907.25']].map((r) => (
                  <tr key={r[0]} className='border-b'>{r.map((c, i) => <td key={i} className={cn('py-1.5', i > 1 && 'text-right')}>{c}</td>)}</tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div className='min-w-0'>
          <h3 className='text-xl font-semibold'>Or send rows from your own system</h3>
          <p className='mt-1 max-w-xl text-muted-foreground'>Up to {config.rowsPerRequest.toLocaleString('en-US')} rows at a time. Send a batch twice with the same id and it counts once.</p>
          <pre className='mt-4 overflow-x-auto border bg-muted p-4 font-mono text-[0.8125rem] leading-5' tabIndex={0}>{curl}</pre>
        </div>
      </div>
      <div className='mt-20 grid items-center gap-x-12 gap-y-6 sm:mt-28 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]'>
        <div className='max-lg:order-2'>
          <h2 className='text-3xl leading-10 font-semibold sm:text-4xl sm:leading-11'>Start with the ferries, or your own table</h2>
          <p className='mt-3 max-w-md text-lg leading-7 text-muted-foreground'>Trying it needs no account, and everything stays in your browser. A new workspace starts empty.</p>
          <div className='mt-5 flex flex-wrap gap-2'>
            <Button size='lg' asChild><Link to='/try'>Try the whole app</Link></Button>
            <Button size='lg' variant='outline' asChild><Link to='/sign-up'>Create an account</Link></Button>
          </div>
        </div>
        <Photo name='harbor' className='aspect-[8/5] w-full object-cover' sizes='(min-width: 1024px) 58vw, 100vw' />
      </div>
    </section>
  );
}
