import { z } from 'zod';

/** Where to go after signing in. Only paths on this site are accepted. */
export const nextSearch = z.object({ next: z.string().max(2000).regex(/^\/(?![/\\])[^\\\s]*$/).optional().catch(undefined) });

/** A full load, so nothing from an earlier session stays in memory. */
export const goNext = (next: string | undefined) => location.assign(next ?? '/dashboard');
