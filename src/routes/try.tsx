import { createFileRoute, redirect } from '@tanstack/react-router';

/** A short address for try mode. */
export const Route = createFileRoute('/try')({
  beforeLoad: () => {
    throw redirect({ to: '/dashboard/$ws', params: { ws: 'try' }, search: {} });
  }
});
