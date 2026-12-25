import { useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useTimeStore } from '~/client/time';
import { useCan } from '~/client/workspace';
import { rangeLength } from '~/core/dates';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { usePanel } from '../panel';

export const shortcuts: { title: string; keys: [string, string][] }[] = [
  { title: 'Go to', keys: [['O', 'Overview'], ['B', 'Dashboards'], ['E', 'Explore'], ['D', 'Data']] },
  { title: 'Time', keys: [['[', 'One period back'], [']', 'One period ahead'], [',', 'One week back'], ['.', 'One week ahead'], ['V', 'Switch between the period and the year before'], ['T', 'Choose dates']] },
  { title: 'Page', keys: [['F', 'Add a filter'], ['N', 'Pin a note'], ['1–9', 'Go to a chart'], ['X', 'Show the chart in focus as a table'], ['P', 'Present this dashboard'], ['?', 'This list']] },
  { title: 'On a chart', keys: [['← →', 'Read the values'], ['Shift ← →', 'Select days'], ['Enter', 'Explain them'], ['N', 'Pin a note there'], ['Esc', 'Close']] }
];

export function Shortcuts({ ws, open, setOpen }: { ws: string; open: boolean; setOpen: (o: boolean) => void }) {
  const navigate = useNavigate();
  const time = useTimeStore();
  const { note } = usePanel();
  const canNote = useCan('editor');
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || el.closest('input, textarea, select, [contenteditable], [role=dialog], [role=menu]')) return;
      const go = (to: '/dashboard/$ws' | '/dashboard/$ws/boards' | '/dashboard/$ws/explore' | '/dashboard/$ws/data') => navigate({ to, params: { ws }, search: (p) => ({ from: p.from, to: p.to, vs: p.vs, step: p.step, f: p.f }) });
      const press = (sel: string) => document.querySelector<HTMLElement>(sel)?.click();
      const { range, compare } = time.state;
      const move = (days: number) => time.set({ range: { from: range.from + days, to: range.to + days } });
      const charts = document.querySelectorAll<HTMLElement>('main [data-chart]');
      const k = e.key.toLowerCase();
      if (k === 'o') go('/dashboard/$ws');
      else if (k === 'b') go('/dashboard/$ws/boards');
      else if (k === 'e') go('/dashboard/$ws/explore');
      else if (k === 'd') go('/dashboard/$ws/data');
      else if (k === '[') move(-rangeLength(range));
      else if (k === ']') move(rangeLength(range));
      else if (k === ',') move(-7);
      else if (k === '.') move(7);
      else if (k === 'v') time.set({ compare: compare.kind === 'year' ? { kind: 'previous' } : { kind: 'year' } });
      else if (k === 't') press('[data-shortcut=dates]');
      else if (k === 'f') press('[data-shortcut=filter]');
      else if (k === 'p') press('[data-shortcut=present]');
      else if (k === 'n' && canNote) note({ from: range.to, to: range.to });
      else if (k === 'x') el.closest('[data-chart]')?.querySelector<HTMLElement>('[data-table-toggle]')?.click();
      else if (/^[1-9]$/.test(k) && charts[+k - 1]) {
        const c = charts[+k - 1];
        c.scrollIntoView({ block: 'center' });
        (c.querySelector<HTMLElement>('[role=group]') ?? c.querySelector<HTMLElement>('button'))?.focus({ preventScroll: true });
      } else if (e.key === '?') setOpen(true);
      else return;
      e.preventDefault();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [navigate, ws, time, note, canNote, setOpen]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className='sm:max-w-3xl'>
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>Every action also works with Tab and Enter.</DialogDescription>
        </DialogHeader>
        <div className='grid gap-x-10 gap-y-5 sm:grid-cols-2'>
          {shortcuts.map((g) => (
            <section key={g.title}>
              <h3 className='border-b border-foreground pb-1 font-semibold'>{g.title}</h3>
              <dl>
                {g.keys.map(([key, what]) => (
                  <div key={key + what} className='flex items-baseline justify-between gap-4 border-b py-1.5'>
                    <dd>{what}</dd>
                    <dt className='shrink-0 font-narrow text-muted-foreground'>{key}</dt>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
