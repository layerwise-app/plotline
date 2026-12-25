import { createFileRoute, redirect } from '@tanstack/react-router';
import { listWorkspaces } from '~/lib/api.functions';
import { getAuthSession } from '~/lib/auth.functions';
import { seo } from '~/utils/seo';

/** Opens the first workspace. Everyone who is signed in has at least 1. */
export const Route = createFileRoute('/dashboard/')({
  beforeLoad: async () => {
    if (!(await getAuthSession())) throw redirect({ to: '/sign-in' });
    const [first] = await listWorkspaces();
    throw redirect({ to: '/dashboard/$ws', params: { ws: first.id }, search: {} });
  },
  head: () => seo({ title: 'Plotline', noindex: true })
});
