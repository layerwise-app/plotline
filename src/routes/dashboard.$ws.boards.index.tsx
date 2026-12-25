import { createFileRoute, Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { useAction, useCan, useWorkspace } from '~/client/workspace';
import { count } from '~/core/format';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/boards/')({
  head: () => seo({ title: 'Dashboards, Plotline', noindex: true }),
  component: Boards
});

function Boards() {
  const { meta } = useWorkspace();
  const can = useCan('editor');
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  return (
    <div className='max-w-4xl'>
      <div className='flex items-end justify-between gap-4'>
        <h1 className='text-3xl leading-10 font-semibold'>Dashboards</h1>
        {can && <Button onClick={() => setOpen(true)}>New dashboard</Button>}
      </div>
      {meta.dashboards.length ? (
        <ul className='mt-6 border-t border-foreground'>
          {meta.dashboards.map((d) => (
            <li key={d.id} className='relative border-b py-4 hover:bg-wash'>
              <h2 className='text-xl font-semibold'>
                <Link to='/dashboard/$ws/boards/$id' params={{ ws: meta.id, id: d.id }} className='after:absolute after:inset-0'>{d.name}</Link>
              </h2>
              <p className='text-muted-foreground'>{d.about && `${d.about} `}{count(d.charts.length, 'chart')}.</p>
            </li>
          ))}
        </ul>
      ) : (
        <p className='mt-6 max-w-xl border-t border-foreground pt-6 text-lg text-muted-foreground'>
          {can ? 'No dashboards yet. Make one for a meeting: a few charts that share the same dates and filters.' : 'No dashboards yet. An editor can make one.'}
        </p>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <NameForm title='New dashboard' submit='Create dashboard' onClose={() => setOpen(false)} onSaved={(id) => navigate({ to: '/dashboard/$ws/boards/$id', params: { ws: meta.id, id } })} />
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function NameForm({ title, submit, board, onClose, onSaved }: { title: string; submit: string; board?: { id: string; name: string; about: string }; onClose: () => void; onSaved?: (id: string) => void }) {
  const { meta } = useWorkspace();
  const run = useAction();
  const [name, setName] = useState(board?.name ?? '');
  const [about, setAbout] = useState(board?.about ?? '');
  const [error, setError] = useState('');
  return (
    <form className='grid gap-4' onSubmit={async (e) => {
      e.preventDefault();
      try {
        const r = await run('dashboard.save', { id: board?.id, name, about, charts: meta.dashboards.find((d) => d.id === board?.id)?.charts ?? [] }, { quiet: true });
        onClose();
        onSaved?.(r!.id);
      } catch (x) {
        setError((x as Error).message);
      }
    }}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>Everyone in the workspace can see it.</DialogDescription>
      </DialogHeader>
      <div className='grid gap-1.5'>
        <Label htmlFor='d-name'>Name</Label>
        <Input id='d-name' required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className='grid gap-1.5'>
        <Label htmlFor='d-about'>What it is for (optional)</Label>
        <Input id='d-about' maxLength={200} value={about} onChange={(e) => setAbout(e.target.value)} />
      </div>
      {error && <p role='alert' className='text-destructive'>{error}</p>}
      <DialogFooter><Button>{submit}</Button></DialogFooter>
    </form>
  );
}
