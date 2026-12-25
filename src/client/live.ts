import type { Range } from '~/core/dates';
import type { Answer, Query, WorkspaceMeta } from '~/core/types';
import { askShare, workspaceOp } from '~/lib/api.functions';
import type { OpInput, OpName, OpOutput } from '~/server/ops';
import { AppError, askMeasure, askQueries, type Ask, type Reply, type Store } from './ask';

/** Collects everything asked in one tick into one request. */
function batcher<Q, A>(limit: number, send: (list: Q[]) => Promise<A[]>) {
  let waiting: { q: Q; ok: (a: A) => void; no: (e: unknown) => void }[] = [];
  const flush = async () => {
    const all = waiting;
    waiting = [];
    for (let i = 0; i < all.length; i += limit) {
      const some = all.slice(i, i + limit);
      send(some.map((w) => w.q)).then((r) => some.forEach((w, k) => w.ok(r[k])), (e) => some.forEach((w) => w.no(e)));
    }
  };
  return (q: Q) =>
    new Promise<A>((ok, no) => {
      if (waiting.push({ q, ok, no }) === 1) setTimeout(flush, 0);
    });
}

const offline = () => new AppError('Plotline can’t reach the server. Check your connection and try again.', 0);

/** A signed-in workspace. The server checks membership and role on every call. */
export class LiveStore implements Store {
  mode = 'live' as const;
  meta: WorkspaceMeta | null = null;
  constructor(readonly ws: string) {}
  async call<K extends OpName>(op: K, input: OpInput<K>): Promise<OpOutput<K>> {
    const r = await workspaceOp({ data: { ws: this.ws, op, json: JSON.stringify(input ?? {}) } }).catch((e: Error) => {
      if (/unauthorized/i.test(e?.message)) throw new AppError('Your session ended. Sign in again.', 401);
      throw offline();
    });
    if (!r.ok) throw new AppError(r.message, r.status);
    return JSON.parse(r.value) as OpOutput<K>;
  }
  private one = batcher<Query, Answer>(40, (queries) => this.call('query', { queries }));
  async ask(a: Ask): Promise<Reply> {
    const m = askMeasure(this.meta!, a);
    const [top, bottom] = await Promise.all(askQueries(m, a).map(this.one));
    return { measure: m, top, bottom: bottom ?? null };
  }
}

type ShareAsk = { chartId: string; metricId: string; split: string | null; filters: Ask['filters']; q: Ask['q']; ranges: Range[] };

/** A shared dashboard. The server builds each question from the saved chart. */
export class SharedStore implements Store {
  mode = 'shared' as const;
  constructor(readonly token: string, readonly pass: string | null, readonly meta: WorkspaceMeta, readonly fixed: Ask['filters']) {}
  async call(): Promise<never> {
    throw new AppError('This link is read-only.', 403);
  }
  private one = batcher<ShareAsk, { top: Answer; bottom: Answer | null }>(30, async (asks) => {
    const r = await askShare({ data: { token: this.token, pass: this.pass, json: JSON.stringify({ asks }) } }).catch(() => {
      throw offline();
    });
    if (!r.ok) throw new AppError(r.message, r.status);
    return JSON.parse(r.value);
  });
  async ask(a: Ask): Promise<Reply> {
    const measure = askMeasure(this.meta, { ...a, filters: [...this.fixed, ...a.filters] });
    if (!a.chart) throw new AppError('This link only answers for its own charts.', 403);
    const r = await this.one({ chartId: a.chart.id, metricId: a.metricId, split: a.split, filters: a.filters, q: a.q, ranges: a.ranges });
    return { measure, ...r };
  }
}
