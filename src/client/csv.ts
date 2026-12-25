import type { RowIn } from '~/core/types';
import type { Ask, Checked, Cut, Parsed } from './csv.worker';

/** Talks to the CSV worker, one question at a time. */
export class CsvReader {
  private worker = new Worker(new URL('./csv.worker.ts', import.meta.url), { type: 'module' });
  private next = 0;
  private waiting = new Map<number, { ok: (v: never) => void; no: (e: Error) => void }>();
  constructor() {
    this.worker.onmessage = (e: MessageEvent<{ id: number; value?: never; error?: string }>) => {
      const w = this.waiting.get(e.data.id);
      this.waiting.delete(e.data.id);
      if (e.data.error) w?.no(new Error(e.data.error));
      else w?.ok(e.data.value as never);
    };
    this.worker.onerror = () => {
      for (const w of this.waiting.values()) w.no(new Error('This file could not be read.'));
      this.waiting.clear();
    };
  }
  private ask<T>(ask: Ask): Promise<T> {
    const id = this.next++;
    return new Promise<T>((ok, no) => {
      this.waiting.set(id, { ok: ok as (v: never) => void, no });
      this.worker.postMessage({ id, ask });
    });
  }
  parse = (file: File, zone: string) => this.ask<Parsed>({ type: 'parse', file, zone });
  check = (o: Omit<Extract<Ask, { type: 'check' }>, 'type'>) => this.ask<Checked>({ type: 'check', ...o });
  cut = () => this.ask<Cut>({ type: 'cut' });
  part = (part: number) => this.ask<RowIn[]>({ type: 'part', part });

  private held = 0;
  private closing = false;
  /** An upload keeps its reader until it ends, even when the page moves on. */
  hold() {
    this.held++;
    return () => {
      if (!--this.held && this.closing) this.worker.terminate();
    };
  }
  close = () => {
    this.closing = true;
    if (!this.held) this.worker.terminate();
  };
}
