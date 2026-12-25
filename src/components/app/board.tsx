import { GripVerticalIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Chart } from '~/core/types';
import { DropdownMenuItem } from '~/components/ui/dropdown-menu';
import { cn } from '~/lib/utils';
import { ChartPlate } from '../chart/plate';

const widths = [2, 3, 4, 6] as const;
const widthName = { 2: 'a third', 3: 'half', 4: 'two thirds', 6: 'full width' };
const span = { 2: 'lg:col-span-2', 3: 'lg:col-span-3', 4: 'lg:col-span-4', 6: 'lg:col-span-6' };

/**
 * Charts in reading order on 6 columns. Drag the handle to move one and the
 * right edge to resize it. On the handle, arrow keys move the chart and Shift
 * with the arrow keys resizes it.
 */
export function Board({ charts, onChange, onEdit }: { charts: Chart[]; onChange?: (c: Chart[], quiet?: boolean) => void; onEdit?: (c: Chart) => void }) {
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{ id: string; over: string | null; after: boolean } | null>(null);
  const [said, setSaid] = useState('');
  const refocus = useRef<string | null>(null);
  useEffect(() => {
    if (refocus.current) grid.current?.querySelector<HTMLElement>(`[data-handle="${refocus.current}"]`)?.focus();
    refocus.current = null;
  }, [charts]);
  const place = (id: string, to: number) => {
    const from = charts.findIndex((c) => c.id === id);
    const next = charts.filter((c) => c.id !== id);
    next.splice(to > from ? to - 1 : to, 0, charts[from]);
    if (next.some((c, i) => c !== charts[i])) onChange?.(next);
  };
  const size = (id: string, o: Partial<Chart>) => onChange?.(charts.map((c) => (c.id === id ? { ...c, ...o } : c)));

  const target = (x: number, y: number, id: string) => {
    for (const el of grid.current?.querySelectorAll<HTMLElement>('[data-cell]') ?? []) {
      const r = el.getBoundingClientRect();
      if (x < r.left - 12 || x > r.right + 12 || y < r.top - 12 || y > r.bottom + 12) continue;
      if (el.dataset.cell === id) return { over: null, after: false };
      const full = r.width > (grid.current?.clientWidth ?? 0) * 0.9;
      return { over: el.dataset.cell!, after: full ? y > r.top + r.height / 2 : x > r.left + r.width / 2 };
    }
    return { over: null, after: false };
  };
  const handle = (c: Chart, i: number) => ({
    'data-handle': c.id,
    'aria-label': `Move ${c.title || 'chart'}. Position ${i + 1} of ${charts.length}, ${widthName[c.w]}. Arrow keys move it, and Shift with the arrow keys resizes it.`,
    onPointerDown: (e: PointerEvent) => {
      if (e.button) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      setDrag({ id: c.id, over: null, after: false });
    },
    onPointerMove: (e: PointerEvent) => {
      if (drag) setDrag({ id: c.id, ...target(e.clientX, e.clientY, c.id) });
    },
    onPointerUp: () => {
      if (drag?.over) place(c.id, charts.findIndex((x) => x.id === drag.over) + (drag.after ? 1 : 0));
      setDrag(null);
    },
    onPointerCancel: () => setDrag(null),
    onKeyDown: (e: KeyboardEvent) => {
      const dir = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[e.key];
      if (!dir) return;
      e.preventDefault();
      refocus.current = c.id;
      if (!e.shiftKey) {
        const to = i + dir;
        if (to < 0 || to >= charts.length) return;
        place(c.id, dir > 0 ? to + 1 : to);
        setSaid(`Moved to position ${to + 1} of ${charts.length}.`);
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        size(c.id, { h: dir > 0 ? 2 : 1 });
        setSaid(dir > 0 ? 'Taller.' : 'Shorter.');
      } else {
        const w = widths[Math.min(3, Math.max(0, widths.indexOf(c.w) + dir))];
        size(c.id, { w });
        setSaid(`Now ${widthName[w]}.`);
      }
    }
  });
  return (
    <div ref={grid} className='grid gap-x-8 gap-y-12 lg:grid-cols-6'>
      {charts.map((c, i) => (
        <div key={c.id} data-cell={c.id} className={cn('group relative min-w-0', span[c.w], drag?.id === c.id && 'opacity-40')}>
          {drag?.over === c.id && <span aria-hidden='true' className={cn('absolute inset-y-0 z-10 w-[3px] bg-now', drag.after ? '-right-4' : '-left-4')} />}
          <ChartPlate
            chart={c}
            heading='h2'
            handle={onChange && (
              <button type='button' {...handle(c, i)} className='-ml-1.5 hidden h-6 w-5 shrink-0 cursor-grab touch-none place-items-center text-before group-hover:text-foreground focus-visible:text-foreground active:cursor-grabbing lg:grid'>
                <GripVerticalIcon className='size-4' aria-hidden='true' />
              </button>
            )}
            menu={onChange && (
              <>
                <DropdownMenuItem onSelect={() => onEdit?.(c)}>Edit chart</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => size(c.id, { h: c.h === 1 ? 2 : 1 })}>{c.h === 1 ? 'Make taller' : 'Make shorter'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onChange(charts.filter((x) => x.id !== c.id))} variant='destructive'>Remove chart</DropdownMenuItem>
              </>
            )}
          />
          {onChange && <Edge chart={c} grid={grid} onSize={(w) => size(c.id, { w })} />}
        </div>
      ))}
      <span className='sr-only' aria-live='polite'>{said}</span>
    </div>
  );
}

function Edge({ chart, grid, onSize }: { chart: Chart; grid: React.RefObject<HTMLDivElement | null>; onSize: (w: Chart['w']) => void }) {
  const [to, setTo] = useState<number | null>(null);
  const at = (e: PointerEvent) => {
    const g = grid.current!.getBoundingClientRect();
    const cell = e.currentTarget.parentElement!.getBoundingClientRect();
    const want = ((e.clientX - cell.left) / g.width) * 6;
    return widths.reduce((a, b) => (Math.abs(b - want) < Math.abs(a - want) ? b : a));
  };
  return (
    <span aria-hidden='true' className='absolute inset-y-0 -right-5 z-10 hidden w-4 cursor-ew-resize touch-none lg:block'
      onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), setTo(chart.w))}
      onPointerMove={(e) => to !== null && setTo(at(e))}
      onPointerUp={(e) => {
        const w = at(e);
        setTo(null);
        if (w !== chart.w) onSize(w);
      }}
      onPointerCancel={() => setTo(null)}>
      <span className={cn('absolute inset-y-0 left-1/2 w-px', to === null ? 'group-hover:bg-border' : 'bg-now')} />
      {to !== null && <span className='absolute top-1/2 right-4 rounded-sm bg-now px-2 py-1 text-sm whitespace-nowrap text-primary-foreground'>{widthName[to as 2]}</span>}
    </span>
  );
}
