import { useState } from 'react';
import { useAction, useCan } from '~/client/workspace';
import { isoDay, parseDay } from '~/core/dates';
import type { Note } from '~/core/types';
import { Button } from '~/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '~/components/ui/dialog';
import { Input } from '~/components/ui/input';
import { Label } from '~/components/ui/label';

type Draft = Partial<Note> & { from: number; to: number };
export function NoteDialog({ note, onClose }: { note: Draft | null; onClose: () => void }) {
  return (
    <Dialog open={note !== null} onOpenChange={(o) => o || onClose()}>
      {note && <NoteForm key={note.id ?? 'new'} note={note} onClose={onClose} />}
    </Dialog>
  );
}

function NoteForm({ note, onClose }: { note: Draft; onClose: () => void }) {
  const run = useAction();
  const can = useCan('editor');
  const [text, setText] = useState(note.text ?? '');
  const [from, setFrom] = useState(isoDay(note.from));
  const [to, setTo] = useState(isoDay(note.to));
  const [error, setError] = useState('');
  const save = async () => {
    const [a, b] = [parseDay(from), parseDay(to)];
    if (!text.trim()) return setError('Write a note first.');
    if (a === null || b === null || b < a) return setError('The last day has to be on or after the first one.');
    try {
      await run('note.save', { id: note.id, from: a, to: b, text }, { quiet: true, done: 'Note pinned. It shows on every chart that covers these days.' });
      onClose();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{note.id ? 'Note' : 'Pin a note'}</DialogTitle>
        <DialogDescription>{can ? 'It appears on every chart that covers these days.' : `Noted by ${note.author || 'a member'}.`}</DialogDescription>
      </DialogHeader>
      <form className='grid gap-4' onSubmit={(e) => (e.preventDefault(), void save())}>
        <div className='grid gap-1.5'>
          <Label htmlFor='note-text'>What happened</Label>
          <Input id='note-text' value={text} maxLength={200} readOnly={!can} placeholder='Storm, 11 sailings canceled' onChange={(e) => (setText(e.target.value), setError(''))} />
        </div>
        <div className='grid grid-cols-2 gap-3'>
          <div className='grid gap-1.5'>
            <Label htmlFor='note-from'>First day</Label>
            <Input id='note-from' type='date' value={from} readOnly={!can} onChange={(e) => (setFrom(e.target.value), e.target.value > to && setTo(e.target.value))} />
          </div>
          <div className='grid gap-1.5'>
            <Label htmlFor='note-to'>Last day</Label>
            <Input id='note-to' type='date' value={to} readOnly={!can} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {error && <p role='alert' className='text-destructive'>{error}</p>}
        {can && (
          <DialogFooter>
            {note.id && (
              <Button type='button' variant='ghost' className='text-destructive sm:mr-auto' onClick={async () => {
                await run('note.delete', { id: note.id! }, { done: 'Note removed.' });
                onClose();
              }}>
                Remove note
              </Button>
            )}
            <Button type='submit'>{note.id ? 'Save note' : 'Pin note'}</Button>
          </DialogFooter>
        )}
      </form>
    </DialogContent>
  );
}
