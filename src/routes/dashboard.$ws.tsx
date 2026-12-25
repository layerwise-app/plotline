import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link, Outlet, redirect, retainSearchParams, useNavigate, useRouterState } from '@tanstack/react-router';
import { useCallback, useMemo, useState } from 'react';
import { PanelProvider } from '~/components/panel';
import { Mark } from '~/components/app/logo';
import { Shell } from '~/components/app/shell';
import { Button } from '~/components/ui/button';
import { LiveStore } from '~/client/live';
import { LocalStore } from '~/client/local';
import { useLinkedTime } from '~/client/linked-time';
import { pageSearch, someFilters } from '~/client/search';
import { TimeProvider } from '~/client/time';
import { dataSpan, WorkspaceProvider } from '~/client/workspace';
import type { Filter, WorkspaceMeta } from '~/core/types';
import { getAuthSession } from '~/lib/auth.functions';
import { seo } from '~/utils/seo';

/**
 * Every signed-in screen, and try mode at /dashboard/try. Try mode never asks
 * the server for anything: its store lives in the browser.
 */
export const Route = createFileRoute('/dashboard/$ws')({
  ssr: false,
  validateSearch: pageSearch,
  search: { middlewares: [retainSearchParams(['from', 'to', 'vs', 'step'])] },
  beforeLoad: async ({ params, location, cause }) => {
    // Checked on the way in. After that, the server checks every action.
    if (params.ws === 'try' || cause === 'stay') return;
    if (!(await getAuthSession())) throw redirect({ to: '/sign-in', search: { next: location.href } });
  },
  head: () => seo({ title: 'Plotline', noindex: true }),
  pendingComponent: Opening,
  component: Workspace
});

let local: Promise<LocalStore> | null = null;
const openLocal = () => (local ??= LocalStore.open().catch((e) => ((local = null), Promise.reject(e))));

function Workspace() {
  const { ws } = Route.useParams();
  const opened = useQuery({
    queryKey: ['open', ws],
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    queryFn: async () => {
      if (ws === 'try') return openLocal();
      const store = new LiveStore(ws);
      store.meta = await store.call('workspace.get', {});
      return store;
    }
  });
  if (opened.isError) return <Closed message={opened.error.message} retry={() => opened.refetch()} />;
  if (!opened.data) return <Opening />;
  const store = opened.data;
  return <Loaded key={ws} store={store} initial={store instanceof LocalStore ? store.meta() : store.meta!} />;
}

function Loaded({ store, initial }: { store: LiveStore | LocalStore; initial: WorkspaceMeta }) {
  const [meta, setMeta] = useState(initial);
  const [version, setVersion] = useState(1);
  const client = useQueryClient();
  const search = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const path = useRouterState({ select: (s) => s.location.pathname });

  const refresh = useCallback(
    async (what: 'data' | 'all' = 'all') => {
      const next = await store.call('workspace.get', {});
      if (store instanceof LiveStore) store.meta = next;
      if (what === 'data') {
        client.removeQueries({ queryKey: ['values'] });
        client.removeQueries({ queryKey: ['imports'] });
        setVersion((v) => v + 1);
      }
      setMeta(next);
    },
    [store, client]
  );

  const span = dataSpan(meta);
  // The sample is seasonal, so it opens against the same weeks a year before.
  const time = useLinkedTime(meta, search, store, store.mode === 'try' ? 'year' : 'previous');
  const filters = useMemo(() => search.f ?? [], [search.f]);
  const setFilters = useCallback((f: Filter[]) => void navigate({ to: '.', resetScroll: false, search: (p) => ({ ...p, f: someFilters(f) }) }), [navigate]);
  const value = useMemo(() => ({ store, meta, version, refresh, filters, setFilters, allowed: null }), [store, meta, version, refresh, filters, setFilters]);
  const present = path.includes('/present/');
  const quiet = !span || /\/(settings|data|upload|metrics|tables)(\/|$)/.test(path);
  const mainMetric = search.m && meta.metrics.some((m) => m.id === search.m) ? search.m : (meta.metrics.find((m) => m.followed) ?? meta.metrics[0])?.id;
  return (
    <WorkspaceProvider value={value}>
      <TimeProvider store={time}>
        <PanelProvider key={path}>{present ? <Outlet /> : <Shell ruler={!quiet} metricId={mainMetric}><Outlet /></Shell>}</PanelProvider>
      </TimeProvider>
    </WorkspaceProvider>
  );
}

function Opening() {
  return (
    <div className='min-h-dvh' role='status' aria-label='Opening the workspace'>
      <div className='flex h-[3.4375rem] items-center gap-2 border-t-3 border-b border-t-foreground px-4 sm:px-6'>
        <Mark size={26} />
        <span className='text-muted-foreground'>Opening…</span>
      </div>
      <div className='mx-auto max-w-[1520px] space-y-6 px-4 pt-6 sm:px-6'>
        <div className='h-9 w-2/3 max-w-xl bg-muted' />
        <div className='skeleton h-80' />
        <div className='skeleton h-56' />
      </div>
    </div>
  );
}

function Closed({ message, retry }: { message: string; retry: () => void }) {
  return (
    <main className='mx-auto flex min-h-dvh max-w-lg flex-col items-start justify-center gap-4 p-6'>
      <Mark size={36} />
      <h1 className='text-2xl font-semibold'>This workspace can’t be opened</h1>
      <p className='text-muted-foreground'>{message}</p>
      <div className='flex gap-2'>
        <Button onClick={retry}>Try again</Button>
        <Button variant='outline' asChild><Link to='/dashboard'>Your workspaces</Link></Button>
      </div>
    </main>
  );
}
