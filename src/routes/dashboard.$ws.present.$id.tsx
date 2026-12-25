import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { ChevronLeftIcon, ChevronRightIcon, XIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useTime } from '~/client/time';
import { useWorkspace } from '~/client/workspace';
import { showRange } from '~/core/dates';
import { ChartPlate } from '~/components/chart/plate';
import { PanelHost, usePanel } from '~/components/panel';
import { Button } from '~/components/ui/button';
import { cn } from '~/lib/utils';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/present/$id')({
  head: () => seo({ title: 'Present, Plotline', noindex: true }),
  component: Present
});

/** One chart at a time, as large as the screen, for a room to read. */
function Present() {
  const { id } = Route.useParams();
  const { meta } = useWorkspace();
  const { range, before } = useTime();
  const { stack } = usePanel();
  const navigate = useNavigate();
  const board = meta.dashboards.find((d) => d.id === id);
  const [at, setAt] = useState(0);
  const [height, setHeight] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const n = board?.charts.length ?? 0;
  const leave = () => navigate({ to: '/dashboard/$ws/boards/$id', params: { ws: meta.id, id }, search: (p) => p });
  useEffect(() => {
    const fit = () => setHeight(Math.max(260, innerHeight - (innerWidth < 700 ? 270 : 250)));
    fit();
    addEventListener('resize', fit);
    void root.current?.requestFullscreen?.().catch(() => {});
    return () => {
      removeEventListener('resize', fit);
      if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
    };
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.defaultPrevented || el.closest('input, select, [role=dialog], [role=menu]')) return;
      if (['ArrowRight', 'PageDown', ' '].includes(e.key) && !el.closest('button, a')) setAt((i) => Math.min(n - 1, i + 1));
      else if (['ArrowLeft', 'PageUp'].includes(e.key)) setAt((i) => Math.max(0, i - 1));
      else if (e.key === 'Home') setAt(0);
      else if (e.key === 'End') setAt(n - 1);
      else if (e.key === 'Escape' && !stack.length) void leave();
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  });
  if (!board || !n)
    return (
      <main className='grid min-h-dvh place-content-center gap-3 p-6'>
        <h1 className='text-2xl font-semibold'>There is nothing to present</h1>
        <p className='text-muted-foreground'>Add a chart to this dashboard first.</p>
        <Button asChild className='justify-self-start'><Link to='/dashboard/$ws/boards' params={{ ws: meta.id }}>All dashboards</Link></Button>
      </main>
    );
  const chart = board.charts[Math.min(at, n - 1)];
  return (
    <div ref={root} className='min-h-dvh border-t-3 border-foreground bg-background' style={{ '--ruler': '0px' } as React.CSSProperties}>
      <div className={cn(stack.length && 'lg:grid lg:grid-cols-[minmax(0,1fr)_27.5rem]')}>
        <main className='flex min-h-dvh min-w-0 flex-col px-5 pt-5 pb-4 sm:px-12 sm:pt-8'>
          <header className='flex items-baseline gap-4'>
            <div className='grow text-lg'><h1 className='inline font-semibold'>{board.name}</h1> <span className='figures ml-2 text-muted-foreground'>{showRange(range)}, against {showRange(before)}</span></div>
            <Button variant='ghost' size='icon' aria-label='Stop presenting' onClick={leave}><XIcon /></Button>
          </header>
          <div className='flex grow flex-col justify-center py-4'>{height > 0 && <ChartPlate key={chart.id} chart={chart} height={height} heading='h2' big />}</div>
          <footer className='flex items-center gap-2'>
            <Button variant='outline' size='icon' aria-label='Previous chart' disabled={!at} onClick={() => setAt(at - 1)}><ChevronLeftIcon /></Button>
            <Button variant='outline' size='icon' aria-label='Next chart' disabled={at >= n - 1} onClick={() => setAt(at + 1)}><ChevronRightIcon /></Button>
            <span className='figures px-2' aria-live='polite'>{at + 1} of {n}</span>
            <span className='eyebrow ml-auto hidden sm:block'>Arrow keys move between charts. Esc leaves.</span>
          </footer>
        </main>
        <PanelHost />
      </div>
    </div>
  );
}
