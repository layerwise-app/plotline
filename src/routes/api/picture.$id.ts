import { createFileRoute } from '@tanstack/react-router';
import { pictureResponse } from '~/server/public';

export const Route = createFileRoute('/api/picture/$id')({
  server: { handlers: { GET: ({ params }) => pictureResponse(params.id) } }
});
