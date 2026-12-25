import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { Range } from '~/core/dates';

/**
 * Pointing at time. A mouse hovers, clicks a point, or drags across a stretch.
 * A finger drags to read values above it, then lifts and taps "Explain". Keys
 * do the same: arrows move, Shift selects, Enter explains, N pins a note.
 */
export type Bin = Range & { x: number };
export type Pointing = { at: number | null; from: number | null; touch: boolean; held: boolean; keys?: boolean };

export function usePointing(o: { bins: Bin[]; onExplain?: (r: Range) => void; onNote?: (r: Range) => void }) {
  const [p, setP] = useState<Pointing>({ at: null, from: null, touch: false, held: false });
  const box = useRef<SVGRectElement | null>(null);
  const down = useRef(false);
  const { bins } = o;
  const nearest = (clientX: number) => {
    const svg = box.current?.ownerSVGElement;
    if (!svg || !bins.length) return null;
    const x = clientX - svg.getBoundingClientRect().left;
    let best = 0;
    for (let i = 1; i < bins.length; i++) if (Math.abs(bins[i].x - x) < Math.abs(bins[best].x - x)) best = i;
    return best;
  };
  const pick = (a: number, b: number): Range => {
    const [i, k] = a < b ? [a, b] : [b, a];
    return { from: bins[i].from, to: bins[k].to };
  };
  const clear = () => setP({ at: null, from: null, touch: false, held: false });
  const at = p.at !== null && p.at < bins.length ? p.at : null;
  const from = p.from !== null && p.from < bins.length ? p.from : null;
  const selection = at !== null && from !== null && from !== at ? pick(from, at) : null;

  const layer = {
    ref: box,
    onPointerDown: (e: PointerEvent) => {
      if (e.button) return;
      const i = nearest(e.clientX);
      if (i === null) return;
      down.current = true;
      if (e.pointerType !== 'touch') e.currentTarget.setPointerCapture(e.pointerId);
      setP({ at: i, from: e.pointerType === 'touch' ? null : i, touch: e.pointerType === 'touch', held: false });
    },
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !down.current) return;
      const i = nearest(e.clientX);
      if (i !== p.at) setP((q) => ({ ...q, at: i, from: down.current ? q.from : null, touch: e.pointerType === 'touch', held: false }));
    },
    onPointerUp: (e: PointerEvent) => {
      if (!down.current) return;
      down.current = false;
      const i = nearest(e.clientX);
      if (i === null) return;
      if (e.pointerType === 'touch') {
        setP({ at: i, from: null, touch: true, held: true });
        return;
      }
      const start = p.from ?? i;
      setP({ at: i, from: null, touch: false, held: false });
      o.onExplain?.(pick(start, i));
    },
    onPointerCancel: () => {
      down.current = false;
      clear();
    },
    onPointerLeave: (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && !down.current) clear();
    }
  };
  const keys = {
    onKeyDown: (e: KeyboardEvent) => {
      if (e.target !== e.currentTarget || !bins.length || e.metaKey || e.ctrlKey || e.altKey) return;
      const last = bins.length - 1;
      const move = { ArrowLeft: -1, ArrowRight: 1, PageUp: -7, PageDown: 7, Home: -1e6, End: 1e6 }[e.key];
      if (move !== undefined) {
        const next = at === null ? last : Math.min(last, Math.max(0, at + move));
        setP({ at: next, from: e.shiftKey ? (from ?? at ?? next) : null, touch: false, held: false, keys: true });
      } else if (e.key === 'Enter' && at !== null) o.onExplain?.(selection ?? pick(at, at));
      else if ((e.key === 'n' || e.key === 'N') && at !== null && o.onNote) o.onNote(selection ?? pick(at, at));
      else if (e.key === 'Escape' && at !== null) clear();
      else return;
      e.preventDefault();
      e.stopPropagation();
    },
    onBlur: (e: React.FocusEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null) && !p.touch) clear();
    }
  };
  return { at, selection, touch: p.touch, held: p.held, byKeys: p.keys === true, layer, keys, clear };
}

/** Values next to the pointer, or above the finger. */
export function Reading({ x, y, width, touch, children }: { x: number; y: number; width: number; touch: boolean; children: ReactNode }) {
  const w = Math.min(250, width - 8);
  const right = !touch && x + w + 18 < width;
  const left = touch ? Math.min(Math.max(4, x - w / 2), width - w - 4) : right ? x + 14 : Math.max(4, x - w - 14);
  return (
    <div
      className='pointer-events-none absolute z-20 rounded-sm bg-popover px-3 py-2 text-sm shadow-lift [&_button]:pointer-events-auto'
      style={touch ? { left, width: w, bottom: `calc(100% - ${Math.max(0, y)}px)` } : { left, top: Math.max(0, y), maxWidth: w }}
    >
      {children}
    </div>
  );
}
