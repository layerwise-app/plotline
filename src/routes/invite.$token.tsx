import { createFileRoute, Link } from '@tanstack/react-router';
import { useState } from 'react';
import { Entry } from '~/components/app/entry';
import { Button } from '~/components/ui/button';
import { seeInvitation, takeInvitation } from '~/lib/api.functions';
import { authClient } from '~/lib/auth-client';
import { getAuthSession } from '~/lib/auth.functions';
import { seo } from '~/utils/seo';

export const Route = createFileRoute('/invite/$token')({
  loader: async ({ params }) => {
    const [invitation, session] = await Promise.all([seeInvitation({ data: { token: params.token } }), getAuthSession()]);
    return { invitation, me: session?.user.email ?? null };
  },
  head: () => seo({ title: 'Invitation, Plotline', noindex: true }),
  component: Invite
});
const may = { owner: 'run everything in it', editor: 'work on its data, metrics, and dashboards', viewer: 'look at its dashboards, filter them, and export' };

function Invite() {
  const { invitation: i, me } = Route.useLoaderData();
  const { token } = Route.useParams();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  if (!i) return <Entry title='This invitation doesn’t work' about='It has expired, was used, or was taken back. Ask for a new one.'><Button asChild><Link to='/'>Go to Plotline</Link></Button></Entry>;
  const next = `/invite/${token}`;
  const right = me?.toLowerCase() === i.email;
  return (
    <Entry title={`Join ${i.workspace}`} about={`You are invited as ${i.role === 'viewer' ? 'a viewer' : `an ${i.role}`}. You can ${may[i.role]}.`}>
      {!me ? (
        <div className='grid gap-3'>
          <p>The invitation is for <b className='font-medium break-all'>{i.email}</b>. Use that address.</p>
          <Button size='lg' asChild><Link to='/sign-up' search={{ next }}>Create an account</Link></Button>
          <Button size='lg' variant='outline' asChild><Link to='/sign-in' search={{ next }}>I have an account</Link></Button>
        </div>
      ) : right ? (
        <div className='grid gap-3'>
          <Button size='lg' disabled={busy} onClick={async () => {
            setBusy(true);
            const r = await takeInvitation({ data: { token } }).catch(() => ({ ok: false as const, message: 'Plotline can’t reach the server. Try again.' }));
            if (r.ok) location.assign(`/dashboard/${r.value.workspaceId}`);
            else {
              setError(r.message);
              setBusy(false);
            }
          }}>{busy ? 'Joining…' : `Join ${i.workspace}`}</Button>
          {error && <p role='alert' className='text-destructive'>{error}</p>}
        </div>
      ) : (
        <div className='grid gap-3'>
          <p>The invitation is for <b className='font-medium break-all'>{i.email}</b>, and you are signed in as <b className='font-medium break-all'>{me}</b>.</p>
          <Button size='lg' onClick={async () => {
            await authClient.signOut();
            location.assign(`/sign-in?next=${encodeURIComponent(next)}`);
          }}>Sign in with the other address</Button>
        </div>
      )}
    </Entry>
  );
}
