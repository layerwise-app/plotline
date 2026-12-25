import { createMiddleware, createServerFn } from '@tanstack/react-start';
import { getRequestHeaders, getRequestUrl } from '@tanstack/react-start/server';
import { z } from 'zod';
import { auth } from '~/lib/auth';
import { site } from '~/lib/site';
import { workspacesOf, createWorkspace as create } from '~/server/access';
import { UserError } from '~/server/errors';
import { runOp } from '~/server/ops';
import { acceptInvitation, loadShare, previewInvitation, queryShare, unlockShare } from '~/server/public';

/**
 * Results travel as `{ ok }`, so messages written for people reach the screen
 * and anything unexpected stays in the server log.
 */
export type Result<T> = { ok: true; value: T } | { ok: false; message: string; status: number };
async function answer<T>(run: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (e) {
    if (e instanceof UserError) return { ok: false, message: e.message, status: e.status };
    console.error('[plotline]', e);
    return { ok: false, message: 'Something went wrong on our side. Try again.', status: 500 };
  }
}
const origin = () => (site.url || getRequestUrl().origin).replace(/\/$/, '');

/** Session cookies are SameSite=None for the embedded preview, so check the origin. */
const sameOrigin = createMiddleware({ type: 'function' }).server(async ({ next }) => {
  const from = getRequestHeaders().get('origin');
  if (from && from !== getRequestUrl().origin) throw new Error('Forbidden');
  return next();
});
const signedIn = createMiddleware({ type: 'function' })
  .middleware([sameOrigin])
  .server(async ({ next }) => {
    const session = await auth.api.getSession({ headers: getRequestHeaders() });
    if (!session) throw new Error('Unauthorized');
    const { id, name, email } = session.user;
    return next({ context: { user: { id, name, email } } });
  });

/** Values are JSON; `src/client/store.ts` gives each action its types. */
const anyInput = (data: { ws: string; op: string; json: string }) =>
  z.object({ ws: z.string().max(64), op: z.string().max(40), json: z.string().max(8_000_000) }).parse(data);

export const workspaceOp = createServerFn({ method: 'POST' })
  .middleware([signedIn])
  .validator(anyInput)
  .handler(({ data, context }) =>
    answer(async () => JSON.stringify((await runOp(context.user, origin(), data.ws, data.op, JSON.parse(data.json))) ?? null))
  );

export const listWorkspaces = createServerFn({ method: 'GET' })
  .middleware([signedIn])
  .handler(({ context }) => workspacesOf(context.user));

export const newWorkspace = createServerFn({ method: 'POST' })
  .middleware([signedIn])
  .validator((d: { name: string }) => z.object({ name: z.string().trim().min(1).max(60) }).parse(d))
  .handler(({ data, context }) =>
    answer(async () => {
      if ((await workspacesOf(context.user)).filter((w) => w.role === 'owner').length >= 10) throw new UserError('You can own up to 10 workspaces.');
      return create(context.user, data.name);
    })
  );

const token = (d: { token: string }) => z.object({ token: z.string().max(64) }).parse(d);
export const seeInvitation = createServerFn({ method: 'GET' }).validator(token).handler(({ data }) => previewInvitation(data.token));
export const takeInvitation = createServerFn({ method: 'POST' })
  .middleware([signedIn])
  .validator(token)
  .handler(({ data, context }) => answer(() => acceptInvitation(context.user, data.token)));

const shareCall = (d: { token: string; pass: string | null }) =>
  z.object({ token: z.string().max(64), pass: z.string().max(100).nullable() }).parse(d);
export const seeShare = createServerFn({ method: 'POST' })
  .validator(shareCall)
  .handler(({ data }) => answer(async () => JSON.stringify(await loadShare(data.token, data.pass))));
export const enterShare = createServerFn({ method: 'POST' })
  .validator((d: { token: string; password: string }) => z.object({ token: z.string().max(64), password: z.string().max(100) }).parse(d))
  .handler(({ data }) => answer(() => unlockShare(data.token, data.password)));
export const askShare = createServerFn({ method: 'POST' })
  .validator((d: { token: string; pass: string | null; json: string }) =>
    z.object({ token: z.string().max(64), pass: z.string().max(100).nullable(), json: z.string().max(200_000) }).parse(d)
  )
  .handler(({ data }) => answer(async () => JSON.stringify(await queryShare(data.token, data.pass, JSON.parse(data.json)))));
