import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { config } from '~/config';
import { useTime } from '~/client/time';
import { useAction, useWorkspace } from '~/client/workspace';
import { isoDay, parseDay, showDay, showRange } from '~/core/dates';
import { basesOf, categoriesOf } from '~/core/metrics';
import type { Dashboard } from '~/core/types';
import type { OpOutput } from '~/server/ops';
import { Button } from '~/components/ui/button';
import { Checkbox } from '~/components/ui/checkbox';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';
import { NativeSelect, NativeSelectOption } from '~/components/ui/native-select';
import { Textarea } from '~/components/ui/textarea';
import { sheetSvg, toPng } from '../chart/export';

type ShareLink = OpOutput<'shares.list'>[number];
const useShares = (board: Dashboard, on: boolean) => {
  const { store, meta } = useWorkspace();
  return useQuery({ queryKey: ['shares', meta.id, board.id], queryFn: () => store.call('shares.list', { dashboardId: board.id }), enabled: on && store.mode === 'live' });
};
export async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied.`);
  } catch {
    toast.error('Copying is blocked here. Select the text and copy it yourself.');
  }
}
function NeedsAccount({ what }: { what: string }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{what} needs an account</DialogTitle>
        <DialogDescription>Try mode stays in this browser, so there is nothing for others to open. A new account starts with an empty workspace and can load this same sample.</DialogDescription>
      </DialogHeader>
      <DialogFooter><Button asChild><Link to='/sign-up'>Create account</Link></Button></DialogFooter>
    </>
  );
}
/** Categories that at least 1 of a dashboard's charts can be filtered by. */
function useFilterNames(board: Dashboard) {
  const { meta } = useWorkspace();
  const tables = new Set(board.charts.flatMap((c) => c.metricIds).flatMap((id) => {
    const m = meta.metrics.find((x) => x.id === id);
    return m ? basesOf(meta, m).map((b) => b.tableId) : [];
  }));
  return [...new Set(meta.tables.filter((t) => tables.has(t.id)).flatMap((t) => categoriesOf(t).map((c) => c.name)))];
}

export function ShareDialog({ board, open, onClose }: { board: Dashboard; open: boolean; onClose: () => void }) {
  const { store } = useWorkspace();
  const shares = useShares(board, open);
  const [edit, setEdit] = useState<ShareLink | 'new' | null>(null);
  useEffect(() => {
    if (open) setEdit(null);
  }, [open]);
  return (
    <Dialog open={open} onOpenChange={(o) => o || onClose()}>
      <DialogContent className='sm:max-w-lg'>
        {store.mode === 'try' ? <NeedsAccount what='Sharing' /> : (
          <>
            <DialogHeader>
              <DialogTitle>Share “{board.name}”</DialogTitle>
              <DialogDescription>A link opens only this dashboard, read-only. Search engines are told to skip it.</DialogDescription>
            </DialogHeader>
            {edit ? <ShareForm board={board} link={edit === 'new' ? null : edit} onDone={() => setEdit(null)} /> : (
              <>
                {shares.isPending && <div className='skeleton h-24' role='status' aria-label='Loading links' />}
                {shares.isError && <p className='text-destructive'>{shares.error.message}</p>}
                {shares.data?.length === 0 && <p className='border-y py-4 text-muted-foreground'>No links yet.</p>}
                <ul className='divide-y empty:hidden'>
                  {shares.data?.map((s) => <LinkRow key={s.id} link={s} onEdit={() => setEdit(s)} />)}
                </ul>
                <DialogFooter><Button onClick={() => setEdit('new')}>New link</Button></DialogFooter>
              </>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function LinkRow({ link, onEdit }: { link: ShareLink; onEdit: () => void }) {
  const run = useAction();
  const client = useQueryClient();
  const over = link.expiresAt !== null && link.expiresAt <= Date.now();
  return (
    <li className='grid gap-2 py-3'>
      <div className='flex gap-2'>
        <Input readOnly value={link.url} aria-label='Share link' onFocus={(e) => e.target.select()} className='h-8 font-mono text-xs' />
        <Button size='sm' variant='outline' onClick={() => copy(link.url, 'Link')}>Copy</Button>
      </div>
      <div className='flex items-center gap-1 text-sm text-muted-foreground'>
        <span className='grow'>
          {over ? 'Ended' : link.hasPassword ? 'Password' : 'Anyone with the link'}
          {link.expiresAt !== null && `${over ? ' on ' : ', until '}${showDay(Math.floor(link.expiresAt / 86_400_000) - 1)}`}
          {`. ${link.allowed.length ? `Filters: ${link.allowed.join(', ')}` : 'No filters'}`}
        </span>
        <Button size='sm' variant='ghost' onClick={onEdit}>Change</Button>
        <Button size='sm' variant='ghost' className='text-destructive' onClick={async () => {
          if (await run('share.revoke', { id: link.id }, { done: 'The link is off.' })) await client.invalidateQueries({ queryKey: ['shares'] });
        }}>Turn off</Button>
      </div>
    </li>
  );
}

function ShareForm({ board, link, onDone }: { board: Dashboard; link: ShareLink | null; onDone: () => void }) {
  const run = useAction();
  const { filters } = useWorkspace();
  const client = useQueryClient();
  const names = useFilterNames(board);
  const [allowed, setAllowed] = useState(new Set(link?.allowed ?? []));
  const [locked, setLocked] = useState(link?.hasPassword ?? false);
  const [password, setPassword] = useState('');
  const [until, setUntil] = useState(link?.expiresAt ? isoDay(Math.floor(link.expiresAt / 86_400_000) - 1) : '');
  const [keep, setKeep] = useState(link ? link.fixed.length > 0 : false);
  const [error, setError] = useState('');
  const fixed = link?.fixed.length ? link.fixed : filters;
  const today = Math.floor(Date.now() / 86_400_000);
  return (
    <form className='grid gap-5' onSubmit={async (e) => {
      e.preventDefault();
      if (locked && !password && !link?.hasPassword) return setError('Enter a password, or untick it.');
      const day = until ? parseDay(until) : null;
      try {
        await run('share.save', {
          id: link?.id, dashboardId: board.id, allowed: [...allowed], fixed: keep ? fixed : [],
          password: !locked ? null : password || undefined,
          expiresAt: day === null ? null : (day + 1) * 86_400_000
        }, { quiet: true, done: link ? 'Link changed.' : 'Link ready to copy.' });
        await client.invalidateQueries({ queryKey: ['shares'] });
        onDone();
      } catch (x) {
        setError((x as Error).message);
      }
    }}>
      <fieldset>
        <legend className='mb-1.5 font-medium'>Visitors may filter by</legend>
        <div className='grid grid-cols-2 gap-x-4'>
          {names.map((n) => (
            <label key={n} className='flex min-h-8 items-center gap-2'>
              <Checkbox checked={allowed.has(n)} onCheckedChange={(v) => setAllowed((a) => {
                const s = new Set(a);
                if (v) s.add(n);
                else s.delete(n);
                return s;
              })} />
              {n}
            </label>
          ))}
        </div>
      </fieldset>
      {fixed.length > 0 && (
        <label className='flex items-start gap-2'>
          <Checkbox className='mt-1' checked={keep} onCheckedChange={(v) => setKeep(v === true)} />
          <span>Always keep these filters on: {fixed.map((f) => `${f.column} ${f.not ? 'is not' : 'is'} ${f.values.join(' or ')}`).join(', ')}</span>
        </label>
      )}
      <div className='grid gap-2'>
        <label className='flex items-center gap-2'><Checkbox checked={locked} onCheckedChange={(v) => setLocked(v === true)} /> Ask for a password</label>
        {locked && <Input type='password' autoComplete='new-password' minLength={6} maxLength={100} aria-label='Password' placeholder={link?.hasPassword ? 'Leave empty to keep the current one' : 'At least 6 characters'} value={password} onChange={(e) => (setPassword(e.target.value), setError(''))} />}
      </div>
      <div className='grid gap-1.5'>
        <Label htmlFor='s-until'>Last day it works (optional)</Label>
        <Input id='s-until' type='date' className='w-44' min={isoDay(today)} value={until} onChange={(e) => setUntil(e.target.value)} />
      </div>
      {error && <p role='alert' className='text-destructive'>{error}</p>}
      <DialogFooter>
        <Button type='button' variant='outline' onClick={onDone}>Cancel</Button>
        <Button>{link ? 'Save link' : 'Create link'}</Button>
      </DialogFooter>
    </form>
  );
}

const toBase64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(s);
};
/** The first charts of the page as one picture, 600 px wide at double density. */
async function boardPicture(board: Dashboard, dates: string, source: string): Promise<Blob> {
  const boxes = [...document.querySelectorAll<HTMLElement>('main [data-chart] [data-sheet]')].filter((b) => b.querySelector('svg[data-export]')).slice(0, 3);
  if (!boxes.length) throw new Error('Show at least 1 chart on this dashboard first.');
  const sheets = await Promise.all(boxes.map((b) => sheetSvg(b, { title: b.dataset.title ?? board.name, dates, source })));
  const width = 720;
  let y = 0;
  const parts = sheets.map((s) => {
    const h = (s.height * width) / s.width;
    const out = s.svg.replace('<svg ', `<svg x="0" y="${y}" `).replace(/width="[\d.]+" height="[\d.]+"/, `width="${width}" height="${h}"`);
    y += h;
    return out;
  });
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${y}" viewBox="0 0 ${width} ${y}">${parts.join('')}</svg>`;
  for (const scale of [2, 1.5, 1]) {
    const png = await toPng(svg, width, y, scale);
    if (png.size < 1_000_000) return png;
  }
  throw new Error('The picture is too large to send.');
}

export function EmailDialog({ board, open, onClose }: { board: Dashboard; open: boolean; onClose: () => void }) {
  const { store, meta, filters } = useWorkspace();
  const run = useAction();
  const time = useTime();
  const shares = useShares(board, open);
  const [to, setTo] = useState('');
  const [shareId, setShareId] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<OpOutput<'dashboard.email'> | null>(null);
  const live = shares.data?.filter((s) => s.expiresAt === null || s.expiresAt > Date.now()) ?? [];
  const list = [...new Set(to.split(/[\s,;]+/).filter(Boolean))];
  const dates = showRange(time.range);
  const close = () => {
    onClose();
    setSent(null);
    setTo('');
    setError('');
  };
  return (
    <Dialog open={open} onOpenChange={(o) => o || close()}>
      <DialogContent className='sm:max-w-lg'>
        {store.mode === 'try' ? <NeedsAccount what='Email' /> : sent ? (
          <>
            <DialogHeader>
              <DialogTitle>{sent.every((s) => s.sent) ? 'Sent' : sent.some((s) => s.sent) ? 'Some emails were not sent' : 'Nothing was sent'}</DialogTitle>
              <DialogDescription>{board.name}, {dates}</DialogDescription>
            </DialogHeader>
            <ul className='divide-y border-y'>
              {sent.map((s) => <li key={s.to} className='py-2'>{s.to}<span className={s.sent ? 'block text-sm text-muted-foreground' : 'block text-sm text-destructive'}>{s.sent ? 'Sent' : s.problem}</span></li>)}
            </ul>
            <DialogFooter><Button onClick={close}>Done</Button></DialogFooter>
          </>
        ) : (
          <form className='grid gap-4' onSubmit={async (e) => {
            e.preventDefault();
            if (!list.length) return setError('Add at least 1 address.');
            if (list.length > config.addressesPerEmail) return setError(`Send to at most ${config.addressesPerEmail} addresses.`);
            setBusy(true);
            setError('');
            try {
              const png = await toBase64(await boardPicture(board, dates, meta.name));
              const search = `?${new URLSearchParams({ from: isoDay(time.range.from), to: isoDay(time.range.to), ...(filters.length ? { f: JSON.stringify(filters) } : {}) })}`;
              setSent(await run('dashboard.email', { dashboardId: board.id, shareId: shareId || null, to: list, dates, search, png }, { quiet: true }));
            } catch (x) {
              setError((x as Error).message);
            } finally {
              setBusy(false);
            }
          }}>
            <DialogHeader>
              <DialogTitle>Email this dashboard</DialogTitle>
              <DialogDescription>Sends a picture of the first charts and a link, once, for {dates}. A workspace can send {config.emailsPerDay} emails a day.</DialogDescription>
            </DialogHeader>
            <div className='grid gap-1.5'>
              <Label htmlFor='e-to'>To</Label>
              <Textarea id='e-to' rows={3} value={to} onChange={(e) => (setTo(e.target.value), setError(''))} placeholder='Up to 10 addresses, separated by commas or lines' />
              <p className='eyebrow'>{list.length} of {config.addressesPerEmail}</p>
            </div>
            <div className='grid gap-1.5'>
              <Label htmlFor='e-link'>Link in the email</Label>
              <NativeSelect id='e-link' className='w-full' value={shareId} onChange={(e) => setShareId(e.target.value)}>
                <NativeSelectOption value=''>For members of this workspace</NativeSelectOption>
                {live.map((s) => <NativeSelectOption key={s.id} value={s.id}>{s.hasPassword ? 'Share link with a password' : 'Share link, open to anyone'}, made {showDay(Math.floor(s.createdAt / 86_400_000))}</NativeSelectOption>)}
              </NativeSelect>
            </div>
            {error && <p role='alert' className='text-destructive'>{error}</p>}
            <DialogFooter>
              <Button type='button' variant='outline' onClick={close}>Cancel</Button>
              <Button disabled={busy}>{busy ? 'Sending…' : 'Send'}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
