import { createFileRoute } from '@tanstack/react-router';
import { receiveRows } from '~/server/public';

export const Route = createFileRoute('/api/rows')({
  server: { handlers: { POST: ({ request }) => receiveRows(request) } }
});
