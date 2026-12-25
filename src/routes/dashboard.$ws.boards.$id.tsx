import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { MoreHorizontalIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAction, useCan, useWorkspace } from '~/client/workspace';
import type { Chart } from '~/core/types';
import { Board } from '~/components/app/board';
import { ChartForm, newChart } from '~/components/app/chart-form';
import { EmailDialog, ShareDialog } from '~/components/app/share';
import { AddFilter, FilterChips } from '~/components/filters';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '~/components/ui/dropdown-menu';
import { seo } from '~/utils/seo';
import { NameForm } from './dashboard.$ws.boards.index';

export const Route = createFileRoute('/dashboard/$ws/boards/$id')({
  head: () => seo({ title: 'Dashboard, Plotline', noindex: true }),
  component: BoardPage
});

function BoardPage() {
  const { id } = Route.useParams();
  const { meta, filters, setFilters } = useWorkspace();
  const can = useCan('editor');
  const run = useAction();
  const navigate = useNavigate();
  const board = meta.dashboards.find((d) => d.id === id);
  // What the person just did shows at once; the saved version follows.
  const [charts, setCharts] = useState<Chart[]>(board?.charts ?? []);
  const [form, setForm] = useState<Chart | null>(null);
  const [dialog, setDialog] = useState<'share' | 'email' | 'name' | 'delete' | null>(null);
  useEffect(() => setCharts(board?.charts ?? []), [board?.charts]);
  if (!board)
    return (
      <div className='py-16'>
        <h1 className='text-2xl font-semibold'>This dashboard isn’t here</h1>
        <p className='mt-1 mb-4 text-muted-foreground'>It may have been deleted.</p>
        <Button asChild><Link to='/dashboard/$ws/boards' params={{ ws: meta.id }}>All dashboards</Link></Button>
      </div>
    );
  const save = async (next: Chart[]) => {
    const old = charts;
    setCharts(next);
    if (!(await run('dashboard.save', { id: board.id, name: board.name, about: board.about, charts: next }))) setCharts(old);
  };
  const saveForm = async (c: Chart) => {
    const next = charts.some((x) => x.id === c.id) ? charts.map((x) => (x.id === c.id ? c : x)) : [...charts, c];
    await run('dashboard.save', { id: board.id, name: board.name, about: board.about, charts: next }, { quiet: true });
  };
  const add = () => setForm(newChart({ metricIds: [meta.metrics[0]?.id ?? ''] }));
  return (
    <div>
      <header className='mb-8 flex flex-wrap items-end justify-between gap-x-8 gap-y-4'>
        <div>
          <h1 className='text-3xl leading-10 font-semibold'>{board.name}</h1>
          {board.about && <p className='max-w-2xl text-muted-foreground'>{board.about}</p>}
        </div>
        <div className='flex flex-wrap items-center gap-2'>
          <FilterChips filters={filters} onChange={setFilters} />
          <AddFilter filters={filters} onChange={setFilters} />
          {can && meta.metrics.length > 0 && <Button variant='outline' size='sm' onClick={add}>Add chart</Button>}
          {can && <Button variant='outline' size='sm' onClick={() => setDialog('share')}>Share</Button>}
          <Button size='sm' asChild data-shortcut='present'><Link to='/dashboard/$ws/present/$id' params={{ ws: meta.id, id }} search={(p) => p}>Present</Link></Button>
          {can && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild><Button variant='ghost' size='icon-sm' aria-label='More for this dashboard'><MoreHorizontalIcon /></Button></DropdownMenuTrigger>
              <DropdownMenuContent align='end' className='w-52'>
                <DropdownMenuItem onSelect={() => setDialog('email')}>Email this dashboard</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('name')}>Rename</DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem variant='destructive' onSelect={() => setDialog('delete')}>Delete dashboard</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </header>
      {charts.length ? (
        <Board charts={charts} onChange={can ? save : undefined} onEdit={setForm} />
      ) : (
        <div className='border-t border-foreground py-10'>
          <p className='max-w-xl text-lg text-muted-foreground'>{meta.metrics.length ? 'This dashboard is empty. Its charts will share the dates on the ruler below.' : 'Charts need a metric. Define one first, then come back.'}</p>
          {can && <Button className='mt-4' onClick={() => (meta.metrics.length ? add() : navigate({ to: '/dashboard/$ws/metrics/$id', params: { ws: meta.id, id: 'new' } }))}>{meta.metrics.length ? 'Add the first chart' : 'Define a metric'}</Button>}
        </div>
      )}
      <ChartForm chart={form} onSave={saveForm} onClose={() => setForm(null)} />
      <ShareDialog board={board} open={dialog === 'share'} onClose={() => setDialog(null)} />
      <EmailDialog board={board} open={dialog === 'email'} onClose={() => setDialog(null)} />
      <Dialog open={dialog === 'name'} onOpenChange={() => setDialog(null)}>
        <DialogContent><NameForm title='Rename dashboard' submit='Save' board={board} onClose={() => setDialog(null)} /></DialogContent>
      </Dialog>
      <Dialog open={dialog === 'delete'} onOpenChange={() => setDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete “{board.name}”?</DialogTitle>
            <DialogDescription>Its charts and share links stop working. Your data and metrics stay.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant='outline' onClick={() => setDialog(null)}>Keep it</Button>
            <Button variant='destructive' onClick={async () => {
              if (await run('dashboard.delete', { id: board.id })) await navigate({ to: '/dashboard/$ws/boards', params: { ws: meta.id } });
            }}>Delete dashboard</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
