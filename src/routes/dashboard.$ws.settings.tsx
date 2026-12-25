import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { config } from '~/config';
import { useAction, useCan, useWorkspace } from '~/client/workspace';
import { showDay } from '~/core/dates';
import type { Role } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/dashboard/$ws/settings')({
  head: () => seo({ title: 'Settings, Plotline', noindex: true }),
  component: Settings
});
const roles: Record<Role, string> = { owner: 'Owner', editor: 'Editor', viewer: 'Viewer' };
const roleWords: Record<Role, string> = {
  owner: 'Everything, including people and settings.',
  editor: 'Data, metrics, dashboards, notes, keys, and share links.',
  viewer: 'Look, filter, and export.'
};
const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function Settings() {
  const { store } = useWorkspace();
  const live = store.mode === 'live';
  return (
    <div className='max-w-3xl space-y-12 pb-10'>
      <h1 className='text-3xl leading-10 font-semibold'>{live ? 'People and settings' : 'Settings'}</h1>
      {live && <People />}
      <General />
      {live ? <Leaving /> : (
        <p className='border-y py-4'>Everything you change here stays in this browser. <Link to='/sign-up' className='text-now underline underline-offset-3'>Create an account</Link> to invite people, share dashboards, and send rows from your own system.</p>
      )}
      <p className='text-sm'><a href='https://layerwise.app' target='_blank' rel='noopener noreferrer' className='text-muted-foreground underline underline-offset-3 hover:text-foreground'>Powered by Layerwise</a></p>
    </div>
  );
}
const Head = ({ children }: { children: React.ReactNode }) => <h2 className='mb-4 border-b border-foreground pb-1.5 text-lg font-semibold'>{children}</h2>;

function General() {
  const { meta } = useWorkspace();
  const owner = useCan('owner');
  const run = useAction();
  const [name, setName] = useState(meta.name);
  const [timeZone, setZone] = useState(meta.timeZone);
  const [weekStart, setStart] = useState(meta.weekStart);
  const [busy, setBusy] = useState(false);
  const zones = [...new Set(['UTC', meta.timeZone, ...Intl.supportedValuesOf('timeZone')])].sort();
  const here = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const same = name.trim() === meta.name && timeZone === meta.timeZone && weekStart === meta.weekStart;
  return (
    <section>
      <Head>Workspace</Head>
      <form className='grid gap-4 sm:grid-cols-2' onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await run('workspace.update', { name, timeZone, weekStart }, { done: 'Settings saved.' });
        setBusy(false);
      }}>
        <div className='grid content-start gap-1.5 sm:col-span-2'><Label htmlFor='w-name'>Name</Label><Input id='w-name' disabled={!owner} required maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className='grid content-start gap-1.5'>
          <Label htmlFor='w-zone'>Time zone</Label>
          <NativeSelect id='w-zone' className='w-full' disabled={!owner} value={timeZone} onChange={(e) => setZone(e.target.value)}>{zones.map((z) => <NativeSelectOption key={z} value={z}>{z.replaceAll('_', ' ')}</NativeSelectOption>)}</NativeSelect>
          {owner && here !== timeZone && zones.includes(here) && <button type='button' className='w-fit text-sm text-now underline underline-offset-3' onClick={() => setZone(here)}>Use {here.replaceAll('_', ' ')}, where you are</button>}
        </div>
        <div className='grid content-start gap-1.5'>
          <Label htmlFor='w-week'>Weeks start on</Label>
          <NativeSelect id='w-week' className='w-full' disabled={!owner} value={weekStart} onChange={(e) => setStart(Number(e.target.value))}>{weekdays.map((d, i) => <NativeSelectOption key={d} value={i}>{d}</NativeSelectOption>)}</NativeSelect>
        </div>
        <p className='text-sm text-muted-foreground sm:col-span-2'>Rows that carry an exact time move to the day they fall on in the new time zone. Rows with only a date stay put.</p>
        {owner ? <Button className='w-fit' disabled={same || busy}>{busy ? 'Saving…' : 'Save'}</Button> : <p className='text-sm text-muted-foreground'>Only owners can change these.</p>}
      </form>
    </section>
  );
}

function People() {
  const { meta, store, refresh } = useWorkspace();
  const owner = useCan('owner');
  const run = useAction();
  const client = useQueryClient();
  const people = useQuery({ queryKey: ['people', meta.id], queryFn: () => store.call('members.list', {}) });
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('viewer');
  const [say, setSay] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const again = () => client.invalidateQueries({ queryKey: ['people', meta.id] });
  const owners = people.data?.members.filter((m) => m.role === 'owner').length ?? 0;
  return (
    <section>
      <Head>People</Head>
      {people.isError && <p className='text-destructive'>{people.error.message}</p>}
      {people.isPending && <div className='skeleton h-24' role='status' aria-label='Loading people' />}
      <ul className='divide-y border-b'>
        {people.data?.members.map((m) => (
          <li key={m.id} className='grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 py-2.5 first:pt-0 sm:grid-cols-[1fr_9rem_5.5rem]'>
            <div className='min-w-0'><p className='truncate font-medium'>{m.name}{m.id === people.data.you && <span className='font-normal text-muted-foreground'>, you</span>}</p><p className='truncate text-sm text-muted-foreground'>{m.email}</p></div>
            {owner ? (
              <NativeSelect size='sm' aria-label={`Role of ${m.name}`} value={m.role} disabled={m.role === 'owner' && owners === 1} onChange={async (e) => {
                await run('member.role', { id: m.id, role: e.target.value as Role });
                await again();
                if (m.id === people.data.you) await refresh();
              }}>{(Object.keys(roles) as Role[]).map((r) => <NativeSelectOption key={r} value={r}>{roles[r]}</NativeSelectOption>)}</NativeSelect>
            ) : <span>{roles[m.role]}</span>}
            {owner && m.id !== people.data.you && <Button size='sm' variant='ghost' className='text-destructive max-sm:col-start-2' onClick={async () => (await run('member.remove', { id: m.id }, { done: `${m.name} no longer has access.` }), again())}>Remove</Button>}
          </li>
        ))}
        {people.data?.invitations.map((i) => (
          <li key={i.id} className='grid grid-cols-[1fr_auto] items-center gap-x-4 py-2.5 sm:grid-cols-[1fr_9rem_5.5rem]'>
            <div className='min-w-0'><p className='truncate'>{i.email}</p><p className='text-sm text-muted-foreground'>{i.expiresAt > Date.now() ? `Invited. The link works until ${showDay(Math.floor(i.expiresAt / 86_400_000), 'long')}.` : 'This invitation has expired. Invite them again.'}</p></div>
            <span className='max-sm:hidden'>{roles[i.role]}</span>
            <Button size='sm' variant='ghost' className='text-destructive' onClick={async () => (await run('invite.revoke', { id: i.id }, { done: 'Invitation taken back.' }), again())}>Take back</Button>
          </li>
        ))}
      </ul>
      {owner && (
        <form className='mt-5 grid gap-x-3 gap-y-2 sm:grid-cols-[1fr_9rem_auto]' onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setSay(null);
          try {
            const r = await run('invite.send', { email, role }, { quiet: true });
            setSay(r?.sent ? { ok: true, text: `Invitation sent to ${email}. It works once, for ${config.invitationDays} days.` } : { ok: false, text: r?.problem ?? 'The email could not be sent.' });
            if (r?.sent) setEmail('');
            await again();
          } catch (x) {
            setSay({ ok: false, text: (x as Error).message });
          }
          setBusy(false);
        }}>
          <div className='grid gap-1.5'><Label htmlFor='i-email'>Invite by email</Label><Input id='i-email' type='email' required maxLength={254} value={email} onChange={(e) => setEmail(e.target.value)} /></div>
          <div className='grid gap-1.5'><Label htmlFor='i-role'>Role</Label><NativeSelect id='i-role' className='w-full' value={role} onChange={(e) => setRole(e.target.value as Role)}>{(Object.keys(roles) as Role[]).reverse().map((r) => <NativeSelectOption key={r} value={r}>{roles[r]}</NativeSelectOption>)}</NativeSelect></div>
          <Button className='self-end' disabled={busy}>{busy ? 'Sending…' : 'Send invitation'}</Button>
          <p className='text-sm text-muted-foreground sm:col-span-3'>{roles[role]}: {roleWords[role]}</p>
          <p role='status' className={`sm:col-span-3 empty:hidden ${say?.ok ? '' : 'text-destructive'}`}>{say?.text}</p>
        </form>
      )}
    </section>
  );
}

function Leaving() {
  const { meta, store } = useWorkspace();
  const owner = useCan('owner');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const gone = () => location.assign('/dashboard');
  const attempt = async (f: () => Promise<unknown>) => {
    try {
      await f();
      gone();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <section>
      <Head>Leave or delete</Head>
      <div className='flex flex-wrap gap-2'>
        <Button variant='outline' onClick={() => attempt(() => store.call('workspace.leave', {}))}>Leave this workspace</Button>
        {owner && <Button variant='outline' className='text-destructive' onClick={() => (setOpen(true), setError(''), setName(''))}>Delete this workspace</Button>}
      </div>
      {error && !open && <p role='alert' className='mt-3 text-destructive'>{error}</p>}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), void attempt(() => store.call('workspace.delete', { name })))}>
            <DialogHeader><DialogTitle>Delete “{meta.name}”?</DialogTitle><DialogDescription>This removes its tables, metrics, dashboards, notes, keys, and share links for everyone. It can’t be undone.</DialogDescription></DialogHeader>
            <div className='grid gap-1.5'><Label htmlFor='d-name'>Type {meta.name} to confirm</Label><Input id='d-name' autoComplete='off' value={name} onChange={(e) => (setName(e.target.value), setError(''))} /></div>
            {error && <p role='alert' className='text-destructive'>{error}</p>}
            <DialogFooter><Button type='button' variant='outline' onClick={() => setOpen(false)}>Keep it</Button><Button variant='destructive' disabled={name.trim() !== meta.name}>Delete workspace</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </section>
  );
}
