import { config } from '~/config';
import type { RowIn } from './types';

/** Characters of JSON in 1 part, so wide rows travel in smaller parts. */
const partSize = 1_500_000;
const encoder = new TextEncoder();
export async function sha256(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
  return [...bytes].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** Cuts rows into parts, always in the same places, with a hash that changes with any row. */
export async function cutRows(rows: RowIn[]): Promise<{ ends: number[]; hash: string }> {
  const ends: number[] = [];
  const hashes: string[] = [];
  let part: string[] = [];
  let size = 0;
  const close = async (end: number) => {
    ends.push(end);
    hashes.push(await sha256(part.join('\n')));
    part = [];
    size = 0;
  };
  for (let i = 0; i < rows.length; i++) {
    const row = JSON.stringify(rows[i]);
    if (part.length && (part.length >= config.rowsPerPart || size + row.length > partSize)) await close(i);
    part.push(row);
    size += row.length + 1;
  }
  if (part.length) await close(rows.length);
  return { ends, hash: await sha256(hashes.join()) };
}
