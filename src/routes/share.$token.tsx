import { useQuery } from '@tanstack/react-query';
import { createFileRoute } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { useLinkedTime } from '~/client/linked-time';
import { SharedStore } from '~/client/live';
import { pageSearch, someFilters } from '~/client/search';
import { TimeProvider } from '~/client/time';
import { WorkspaceProvider } from '~/client/workspace';
import { showKey } from '~/core/format';
import type { Filter } from '~/core/types';
import { Board } from '~/components/app/board';
import { Entry } from '~/components/app/entry';
import { Badge, Mark } from '~/components/app/logo';
import { ThemeButton } from '~/components/app/shell';
import { AddFilter, FilterChips } from '~/components/filters';
import { PanelHost, PanelProvider, usePanel } from '~/components/panel';
import { Ruler } from '~/components/ruler';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { enterShare, seeShare } from '~/lib/api.functions';
import { cn } from '~/lib/utils';
import type { loadShare } from '~/server/public';
import { seo } from '~/utils/seo';

/** One dashboard, read-only, for anyone who has the link. */
export const Route = createFileRoute('/share/$token')({
  ssr: false,
  validateSearch: pageSearch.pick({ from: true, to: true, vs: true, step: true, f: true }),
  head: () => {
    const h = seo({ title: 'Shared dashboard, Plotline', noindex: true });
    return { ...h, meta: [...h.meta, { name: 'referrer', content: 'no-referrer' }] };
  },
  component: SharePage
});
type Loaded = Awaited<ReturnType<typeof loadShare>>;
type Open = Extract<Loaded, { state: 'open' }>;

function SharePage() {
  const { token } = Route.useParams();
  const slot = `plotline-share-${token}`;
  const [pass, setPass] = useState<string | null>(() => sessionStorage.getItem(slot));
  const share = useQuery({
    queryKey: ['share', token, pass],
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const r = await seeShare({ data: { token, pass } });
      if (!r.ok) throw new Error(r.message);
      return JSON.parse(r.value) as Loaded;
    }
  });
  if (share.isError) return <Entry title='The dashboard didn’t load' about='Plotline can’t reach the server.'><Button onClick={() => share.refetch()}>Try again</Button></Entry>;
  if (!share.data) return <div className='min-h-dvh space-y-6 border-t-3 border-foreground px-4 pt-20 sm:px-6' role='status' aria-label='Opening the dashboard'><div className='h-9 w-2/3 max-w-xl bg-muted' /><div className='skeleton h-96' /></div>;
  if (share.data.state === 'closed') return <Entry title='This link is closed' about='It has ended or was turned off. Ask the person who sent it for a new one.'><span /></Entry>;
  if (share.data.state === 'locked') return <Locked token={token} onPass={(p) => (sessionStorage.setItem(slot, p), setPass(p))} />;
  return <Shared data={share.data} token={token} pass={pass} />;
}

function Locked({ token, onPass }: { token: string; onPass: (p: string) => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Entry title='This dashboard has a password' about='The person who shared it can tell you what it is.'>
      <form className='grid gap-4' onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await enterShare({ data: { token, password } }).catch(() => ({ ok: false as const, message: 'Plotline can’t reach the server. Try again.' }));
        setBusy(false);
        if (r.ok) onPass(r.value.pass);
        else setError(r.message);
      }}>
        <div className='grid gap-1.5'><Label htmlFor='password'>Password</Label><Input id='password' type='password' autoFocus required maxLength={100} value={password} onChange={(e) => (setPassword(e.target.value), setError(''))} /></div>
        {error && <p role='alert' className='text-destructive'>{error}</p>}
        <Button size='lg' disabled={busy}>{busy ? 'Opening…' : 'Open the dashboard'}</Button>
      </form>
    </Entry>
  );
}

function Shared({ data, token, pass }: { data: Open; token: string; pass: string | null }) {
  const search = Route.useSearch();
  const navigate = Route.useNavigate();
  const store = useMemo(() => new SharedStore(token, pass, data.meta, data.fixed), [token, pass, data]);
  const time = useLinkedTime(data.meta, search, store);
  const filters = useMemo(() => (search.f ?? []).filter((f) => data.allowed.some((a) => a.toLowerCase() === f.column.toLowerCase())), [search.f, data.allowed]);
  const setFilters = useCallback((f: Filter[]) => void navigate({ to: '.', resetScroll: false, search: (p) => ({ ...p, f: someFilters(f) }) }), [navigate]);
  const value = useMemo(() => ({ store, meta: data.meta, version: 1, refresh: async () => {}, filters, setFilters, allowed: data.allowed }), [store, data, filters, setFilters]);
  return (
    <WorkspaceProvider value={value}>
      <TimeProvider store={time}>
        <PanelProvider><SharedPage data={data} filters={filters} setFilters={setFilters} /></PanelProvider>
      </TimeProvider>
    </WorkspaceProvider>
  );
}

function SharedPage({ data, filters, setFilters }: { data: Open; filters: Filter[]; setFilters: (f: Filter[]) => void }) {
  const { stack } = usePanel();
  const { dashboard, meta, allowed, fixed } = data;
  return (
    <div className='min-h-dvh border-t-3 border-foreground'>
      <header className='mx-auto flex h-13 max-w-[1520px] items-center gap-2 px-4 sm:px-6'>
        <Mark size={26} /><span className='font-semibold'>{meta.name}</span><span className='eyebrow'>Shared, read-only</span><span className='grow' /><ThemeButton />
      </header>
      <div className={cn('mx-auto max-w-[1520px] border-t', stack.length > 0 && 'lg:grid lg:grid-cols-[minmax(0,1fr)_27.5rem]')}>
        <main className='min-w-0 px-4 pt-6 pb-10 sm:px-6'>
          <div className='mb-8 flex flex-wrap items-end justify-between gap-4'>
            <div>
              <h1 className='text-3xl leading-10 font-semibold'>{dashboard.name}</h1>
              {dashboard.about && <p className='max-w-2xl text-muted-foreground'>{dashboard.about}</p>}
              {fixed.length > 0 && <p className='eyebrow mt-1'>Shown where {fixed.map((f) => `${f.column.toLowerCase()} ${f.not ? 'is not' : 'is'} ${f.values.map(showKey).join(' or ')}`).join(' and ')}</p>}
            </div>
            {allowed.length > 0 && <div className='flex flex-wrap items-center gap-2'><FilterChips filters={filters} onChange={setFilters} /><AddFilter filters={filters} onChange={setFilters} only={allowed} /></div>}
          </div>
          {dashboard.charts.length ? <Board charts={dashboard.charts} /> : <p className='text-lg text-muted-foreground'>This dashboard has no charts yet.</p>}
        </main>
        <PanelHost />
      </div>
      <footer className='mx-auto flex max-w-[1520px] items-center justify-between gap-4 border-t px-4 pt-5 pb-[calc(var(--ruler)+1.25rem)] sm:px-6'><Badge /></footer>
      <Ruler metricId={dashboard.charts[0]?.metricIds[0]} />
    </div>
  );
}
