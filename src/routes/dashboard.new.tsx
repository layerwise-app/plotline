import { createFileRoute, Link, redirect, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { Entry } from '~/components/app/entry';
import { Button } from '~/components/ui/button';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { newWorkspace } from '~/lib/api.functions';
import { getAuthSession } from '~/lib/auth.functions';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/new')({
  beforeLoad: async () => {
    if (!(await getAuthSession())) throw redirect({ to: '/sign-in' });
  },
  head: () => seo({ title: 'New workspace, Plotline', noindex: true }),
  component: NewWorkspace
});

function NewWorkspace() {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Entry title='New workspace' about='Tables, metrics, and dashboards stay inside it. Invite people once it’s there.'>
      <form className='grid gap-4' onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        const r = await newWorkspace({ data: { name } }).catch(() => ({ ok: false as const, message: 'Plotline can’t reach the server. Try again.' }));
        setBusy(false);
        if (r.ok) await navigate({ to: '/dashboard/$ws', params: { ws: r.value }, search: {} });
        else setError(r.message);
      }}>
        <div className='grid gap-1.5'>
          <Label htmlFor='name'>Name</Label>
          <Input id='name' required maxLength={60} autoFocus value={name} onChange={(e) => (setName(e.target.value), setError(''))} />
        </div>
        {error && <p role='alert' className='text-destructive'>{error}</p>}
        <Button disabled={busy}>{busy ? 'Creating…' : 'Create workspace'}</Button>
        <Button variant='link' asChild><Link to='/dashboard'>Back</Link></Button>
      </form>
    </Entry>
  );
}
