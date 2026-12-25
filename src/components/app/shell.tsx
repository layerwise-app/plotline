import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useRouterState } from '@tanstack/react-router';
import { CheckIcon, ChevronDownIcon, KeyboardIcon, MoonIcon, SunIcon } from 'lucide-react';
import { useTheme } from 'next-themes';
import { useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import type { LocalStore } from '~/client/local';
import { useWorkspace } from '~/client/workspace';
import { listWorkspaces } from '~/lib/api.functions';
import { authClient } from '~/lib/auth-client';
import { Button } from '~/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { cn } from '~/lib/utils';
import { usePanel, PanelHost } from '../panel';
import { Ruler } from '../ruler';
import { Mark } from './logo';
import { Shortcuts } from './shortcuts';
import { Unfinished } from './unfinished';

const tabs = [
  { to: '/dashboard/$ws', label: 'Overview', exact: true },
  { to: '/dashboard/$ws/boards', label: 'Dashboards' },
  { to: '/dashboard/$ws/explore', label: 'Explore' },
  { to: '/dashboard/$ws/data', label: 'Data' }
] as const;

export function ThemeButton() {
  const { resolvedTheme, setTheme } = useTheme();
  return (
    <Button variant='ghost' size='icon-sm' aria-label='Switch between light and dark' onClick={() => setTheme(resolvedTheme === 'dark' ? 'light' : 'dark')}>
      <SunIcon className='hidden dark:block' />
      <MoonIcon className='dark:hidden' />
    </Button>
  );
}

export function Shell({ children, ruler, metricId }: { children: ReactNode; ruler: boolean; metricId?: string }) {
  const { meta, store } = useWorkspace();
  const { stack } = usePanel();
  const [help, setHelp] = useState(false);
  const path = useRouterState({ select: (s) => s.location.pathname });
  const wide = stack.length > 0;
  return (
    <div className='min-h-dvh' style={{ '--ruler': ruler ? undefined : '0px' } as React.CSSProperties} data-shell>
      <a href='#content' className='sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-background focus:p-2'>Skip to content</a>
      <header className='sticky top-0 z-20 border-t-3 border-b border-t-foreground bg-background'>
        <div className='mx-auto flex h-[3.25rem] max-w-[1520px] items-center gap-x-1 px-4 sm:px-6'>
          <WorkspaceMenu />
          <nav aria-label='Main' className='ml-4 hidden h-full md:flex'><Tabs path={path} /></nav>
          <span className='grow' />
          {store.mode === 'try' && <TryActions />}
          <Button variant='ghost' size='icon-sm' className='hidden sm:inline-flex' aria-label='Keyboard shortcuts' title='Keyboard shortcuts (?)' onClick={() => setHelp(true)}><KeyboardIcon /></Button>
          <ThemeButton />
        </div>
        <nav aria-label='Main' className='flex h-11 border-t px-2 md:hidden'><Tabs path={path} phone /></nav>
      </header>
      <div className={cn('mx-auto max-w-[1520px]', wide && 'lg:grid lg:grid-cols-[minmax(0,1fr)_27.5rem]')}>
        <main id='content' className='min-w-0 px-4 pt-6 pb-[calc(var(--ruler)+3rem)] sm:px-6' key={meta.id}><Unfinished />{children}</main>
        <PanelHost />
      </div>
      {ruler && <Ruler metricId={metricId} />}
      <Shortcuts ws={meta.id} open={help} setOpen={setHelp} />
    </div>
  );
}

function Tabs({ path, phone }: { path: string; phone?: boolean }) {
  const { meta } = useWorkspace();
  return tabs.map((t) => {
    const base = t.to.replace('$ws', meta.id);
    const on = 'exact' in t ? path.replace(/\/$/, '') === base : path.startsWith(base);
    return (
      <Link key={t.to} to={t.to} params={{ ws: meta.id }} search={(p) => ({ from: p.from, to: p.to, vs: p.vs, step: p.step, f: p.f })} aria-current={on ? 'page' : undefined}
        className={cn('flex items-center border-b-2 px-3 text-[0.9375rem]', phone && 'grow justify-center px-1', on ? 'border-foreground font-medium' : 'border-transparent text-muted-foreground hover:text-foreground')}>
        {t.label}
      </Link>
    );
  });
}

function useReset() {
  const { store, refresh } = useWorkspace();
  const navigate = useNavigate();
  return async () => {
    await (store as LocalStore).reset();
    await refresh('data');
    // Named, because a link that leaves the dates out keeps them.
    await navigate({ to: '/dashboard/$ws', params: { ws: 'try' }, search: { from: undefined, to: undefined, vs: undefined, step: undefined } });
    toast('The sample is back to how it started.');
  };
}

/** On a phone, Reset is in the workspace menu, so the name has room. */
function TryActions() {
  const reset = useReset();
  return (
    <>
      <Button variant='ghost' size='sm' className='hidden sm:inline-flex' onClick={reset}>Reset</Button>
      <Button size='sm' asChild><Link to='/sign-up'>Create account</Link></Button>
    </>
  );
}

function WorkspaceMenu() {
  const { meta, store } = useWorkspace();
  const navigate = useNavigate();
  const live = store.mode === 'live';
  const reset = useReset();
  const list = useQuery({ queryKey: ['workspaces'], queryFn: () => listWorkspaces(), enabled: live });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className='-ml-1 flex h-9 min-w-0 items-center gap-2 rounded-sm px-1 text-left hover:bg-muted'>
          <Mark size={26} />
          <span className='max-w-52 truncate font-semibold'>{meta.name}</span>
          {!live && <span className='eyebrow hidden sm:inline'>Sample</span>}
          <ChevronDownIcon className='size-4 shrink-0 text-muted-foreground' aria-hidden='true' />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='start' className='w-64'>
        {live && (
          <>
            <DropdownMenuLabel>Workspaces</DropdownMenuLabel>
            {list.data?.map((w) => (
              <DropdownMenuItem key={w.id} onSelect={() => navigate({ to: '/dashboard/$ws', params: { ws: w.id }, search: {} })}>
                <span className='grow truncate'>{w.name}</span>
                {w.id === meta.id && <CheckIcon />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem asChild><Link to='/dashboard/new'>New workspace</Link></DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem asChild><Link to='/dashboard/$ws/settings' params={{ ws: meta.id }}>{live ? 'People and settings' : 'Settings'}</Link></DropdownMenuItem>
        {!live && <DropdownMenuItem className='sm:hidden' onSelect={() => void reset()}>Reset the sample</DropdownMenuItem>}
        <DropdownMenuSeparator />
        {live ? (
          <DropdownMenuItem onSelect={async () => {
            await authClient.signOut();
            location.href = '/';
          }}>Sign out</DropdownMenuItem>
        ) : (
          <DropdownMenuItem asChild><Link to='/'>About Plotline</Link></DropdownMenuItem>
        )}
        <DropdownMenuItem asChild><a href='https://layerwise.app' target='_blank' rel='noopener noreferrer' className='text-muted-foreground'>Powered by Layerwise</a></DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
