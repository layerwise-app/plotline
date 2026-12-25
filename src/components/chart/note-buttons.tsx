import { useEffect, useRef, useState } from 'react';
import { useCan } from '~/client/workspace';
import { showDay, showRange } from '~/core/dates';
import type { Note } from '~/core/types';
import { textWidth, type Pin } from './scale';
import { Reading } from './pointer';

/**
 * A finger-sized button over every bracket, with or without words beside it.
 * It opens the whole note.
 */
export function NoteButtons({ pins, width, top, compact, onOpen }: { pins: Pin[]; width: number; top: number; compact?: boolean; onOpen?: (n: Note) => void }) {
  const [id, setId] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const can = useCan('editor');
  const on = pins.find((p) => p.note.id === id);
  const shown = on !== undefined;
  useEffect(() => {
    if (!shown) return;
    const away = (e: Event) => box.current?.contains(e.target as Node) || setId(null);
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setId(null);
    };
    addEventListener('pointerdown', away);
    addEventListener('focusin', away);
    addEventListener('keydown', esc, true);
    return () => {
      removeEventListener('pointerdown', away);
      removeEventListener('focusin', away);
      removeEventListener('keydown', esc, true);
    };
  }, [shown]);
  // Bare brackets come last, so they stay on top of a neighbor's words.
  const mids = pins.map((p) => p.mid).sort((a, b) => a - b);
  const order = [...pins].sort((p, q) => Number(q.text !== '') - Number(p.text !== ''));
  return (
    <div ref={box}>
      {order.map((p) => {
        const i = mids.indexOf(p.mid);
        // Neighbors share the room between them.
        const from = Math.max(0, Math.min(p.a, p.mid - 18), i ? (mids[i - 1] + p.mid) / 2 : 0);
        const to = Math.min(width, Math.max(p.b, p.mid + 18), i < mids.length - 1 ? (mids[i + 1] + p.mid) / 2 : width);
        const [a, b] = p.text ? [Math.min(from, p.tx), Math.max(to, p.tx + textWidth(p.text))] : [from, to];
        return (
          <button key={p.note.id} type='button' data-note={p.note.id} tabIndex={compact ? -1 : 0} className='absolute top-0 cursor-pointer rounded-sm' style={{ left: a, width: b - a, height: top + 4 }}
            aria-expanded={p === on} aria-label={`Note, ${dates(p.note)}: ${p.note.text}`} onClick={() => setId(p === on ? null : p.note.id)} />
        );
      })}
      {on && (
        <Reading x={on.mid} y={top + 6} width={width} touch={false}>
          <p className='figures text-muted-foreground'>{dates(on.note)}</p>
          <p className='font-medium break-words'>{on.note.text}</p>
          {on.note.author && <p className='text-muted-foreground'>Noted by {on.note.author}</p>}
          {can && onOpen && <button type='button' className='mt-1 min-h-8 text-now underline underline-offset-3' onClick={() => (setId(null), onOpen(on.note))}>Edit note</button>}
        </Reading>
      )}
    </div>
  );
}
const dates = (n: Note) => (n.from === n.to ? showDay(n.from) : showRange(n));
