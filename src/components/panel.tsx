import { ArrowLeftIcon, XIcon } from 'lucide-react';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Compare, Range } from '~/core/dates';
import type { Chart, Filter, Note } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Explain } from './explain';
import { Inspector } from './inspector';
import { NoteDialog } from './notes';

/**
 * The page's side panel. Explanations and opened numbers share it, one on top
 * of the other, so there is always a way back.
 */
export type ExplainView = {
  type: 'explain'; metricId: string; range: Range; filters: Filter[]; chart?: Chart | null;
  /** What a sentence on the page compared with, when that isn't the ruler's choice. */
  compare?: Compare;
};
export type NumberView = { type: 'number'; metricId: string; range: Range; filters: Filter[]; chart?: Chart | null };
type View = ExplainView | NumberView;
type Panel = {
  stack: View[];
  open: (v: View) => void;
  push: (v: View) => void;
  back: () => void;
  close: () => void;
  note: (n: Partial<Note> & { from: number; to: number }) => void;
};
const Context = createContext<Panel | null>(null);
export function usePanel() {
  const p = useContext(Context);
  if (!p) throw new Error('PanelProvider is missing.');
  return p;
}

export function PanelProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<View[]>([]);
  const [note, setNote] = useState<(Partial<Note> & { from: number; to: number }) | null>(null);
  const from = useRef<HTMLElement | null>(null);
  const open = useCallback((v: View) => {
    from.current = document.activeElement as HTMLElement | null;
    setStack([v]);
  }, []);
  const push = useCallback((v: View) => setStack((s) => [...s, v]), []);
  const back = useCallback(() => setStack((s) => s.slice(0, -1)), []);
  const close = useCallback(() => {
    setStack([]);
    from.current?.focus?.({ preventScroll: true });
  }, []);
  const value = useMemo(() => ({ stack, open, push, back, close, note: setNote }), [stack, open, push, back, close]);
  return (
    <Context value={value}>
      {children}
      <NoteDialog note={note} onClose={() => setNote(null)} />
    </Context>
  );
}

/** Beside the page on a wide screen, a sheet above the ruler on a phone. */
export function PanelHost({ inline = false }: { inline?: boolean }) {
  const { stack, back, close } = usePanel();
  const view = stack[stack.length - 1];
  const heading = useRef<HTMLHeadingElement>(null);
  const key = view && JSON.stringify([view.type, view.metricId, view.range, view.filters, view.type === 'explain' && view.compare, stack.length]);
  useEffect(() => {
    if (key) heading.current?.focus({ preventScroll: true });
  }, [key]);
  useEffect(() => {
    if (!view) return;
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role=dialog][data-state=open],[role=menu]')) close();
    };
    addEventListener('keydown', esc);
    return () => removeEventListener('keydown', esc);
  }, [view, close]);
  if (!view) return null;
  return (
    <aside
      aria-label={view.type === 'explain' ? 'What changed' : 'Where this number comes from'}
      className={
        inline
          ? 'panel-in fixed inset-x-0 bottom-0 z-40 max-h-[78dvh] overflow-y-auto border-t-2 border-foreground bg-background p-4 shadow-lift lg:static lg:max-h-none lg:border-t-0 lg:border-l lg:border-border lg:p-0 lg:pl-6 lg:shadow-none'
          : 'panel-in fixed inset-x-0 bottom-(--ruler) z-30 max-h-[62dvh] overflow-y-auto border-t-2 border-foreground bg-background p-4 shadow-lift lg:sticky lg:inset-auto lg:top-14 lg:z-10 lg:h-[calc(100dvh-3.5rem-var(--ruler))] lg:max-h-none lg:border-t-0 lg:border-l lg:border-border lg:p-6 lg:shadow-none'
      }
    >
      <div className='mb-1 flex items-center gap-1'>
        {stack.length > 1 && (
          <Button variant='ghost' size='icon-sm' className='-ml-2' onClick={back} aria-label='Back'>
            <ArrowLeftIcon />
          </Button>
        )}
        <span className='eyebrow grow'>{view.type === 'explain' ? 'What changed' : 'Where this number comes from'}</span>
        <Button variant='ghost' size='icon-sm' className='-mr-2' onClick={close} aria-label='Close'>
          <XIcon />
        </Button>
      </div>
      {view.type === 'explain' ? <Explain key={key} view={view} heading={heading} /> : <Inspector key={key} view={view} heading={heading} />}
    </aside>
  );
}

/** Any number in the app. Pressing it shows how it was made. */
export function Num({ children, className = '', nested, ...v }: Omit<NumberView, 'type'> & { children: ReactNode; className?: string; nested?: boolean }) {
  const { open, push } = usePanel();
  return (
    <button type='button' title='See where this number comes from' className={`opens figures ${className}`} onClick={(e) => {
      e.stopPropagation();
      (nested ? push : open)({ type: 'number', ...v });
    }}>
      {children}
    </button>
  );
}
