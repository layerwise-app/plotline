import narrow from '@fontsource/fira-sans-condensed/files/fira-sans-condensed-latin-400-normal.woff2?url';
import narrowMedium from '@fontsource/fira-sans-condensed/files/fira-sans-condensed-latin-500-normal.woff2?url';
import sans from '@fontsource/fira-sans/files/fira-sans-latin-600-normal.woff2?url';
import { toCsv } from '~/core/csv';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);

let fontCss: Promise<string> | null = null;
const fonts = () =>
  (fontCss ??= Promise.all(
    ([['Fira Sans Condensed', 400, narrow], ['Fira Sans Condensed', 500, narrowMedium], ['Fira Sans', 600, sans]] as const).map(async ([name, weight, url]) => {
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      let s = '';
      for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
      return `@font-face{font-family:'${name}';font-weight:${weight};src:url(data:font/woff2;base64,${btoa(s)}) format('woff2')}`;
    })
  ).then((l) => l.join('')));

/** Any CSS color as hex, so other drawing tools can read it. */
const hexes = new Map<string, string>();
function hex(color: string): string {
  if (!color || color === 'none' || color.startsWith('url')) return color || 'none';
  let out = hexes.get(color);
  if (!out) {
    const g = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
    g.fillStyle = color;
    g.fillRect(0, 0, 1, 1);
    const [r, gr, b, a] = g.getImageData(0, 0, 1, 1).data;
    out = a === 0 ? 'none' : `#${[r, gr, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
    hexes.set(color, out);
  }
  return out;
}

/** Turns theme variables and classes into plain attributes. */
function flatten(svg: SVGSVGElement): string {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  const from = [svg, ...svg.querySelectorAll<SVGElement>('*')];
  const to = [copy, ...copy.querySelectorAll<SVGElement>('*')];
  from.forEach((el, i) => {
    const out = to[i];
    const s = getComputedStyle(el);
    if (['path', 'rect', 'line', 'circle', 'text'].includes(el.tagName)) {
      out.setAttribute('fill', hex(s.fill));
      out.setAttribute('stroke', hex(s.stroke));
      if (el.tagName === 'text') {
        out.setAttribute('font-family', s.fontFamily);
        out.setAttribute('font-size', s.fontSize);
        out.setAttribute('font-weight', s.fontWeight);
        out.setAttribute('paint-order', s.paintOrder);
        out.setAttribute('stroke-width', s.strokeWidth);
      }
    }
    out.removeAttribute('class');
    out.removeAttribute('style');
  });
  return copy.innerHTML;
}

export type Sheet = { title: string; dates: string; source: string };
const PAD = 28;

/** Lays out every drawing inside `box` with a title, dates, and a source. */
export async function sheetSvg(box: HTMLElement, sheet: Sheet, table?: (string | number | null)[][]): Promise<{ svg: string; width: number; height: number }> {
  const css = getComputedStyle(document.documentElement);
  const v = (n: string) => css.getPropertyValue(n).trim();
  const area = box.getBoundingClientRect();
  const drawings = [...box.querySelectorAll<SVGSVGElement>('svg[data-export]')];
  let body = '';
  let width = Math.max(320, area.width);
  let height = 0;
  if (drawings.length)
    for (const d of drawings) {
      const r = d.getBoundingClientRect();
      const [x, y] = [r.left - area.left, r.top - area.top];
      height = Math.max(height, y + r.height);
      body += `<svg x="${x}" y="${y}" width="${r.width}" height="${r.height}" overflow="hidden">${flatten(d)}</svg>`;
    }
  else if (table) {
    const rows = table.slice(0, 31);
    const col = width / table[0].length;
    rows.forEach((row, i) => {
      row.forEach((c, k) => {
        body += `<text x="${k ? (k + 1) * col - 6 : 0}" y="${i * 24 + 16}" text-anchor="${k ? 'end' : 'start'}" font-family="Fira Sans Condensed" font-size="14" font-weight="${i ? 400 : 500}" fill="${v('--foreground')}">${esc(String(c ?? '–'))}</text>`;
      });
      body += `<line x1="0" x2="${width}" y1="${i * 24 + 24}" y2="${i * 24 + 24}" stroke="${v('--grid')}"/>`;
    });
    height = rows.length * 24 + 4;
  }
  width += PAD * 2;
  const total = height + 118;
  const text = (x: number, y: number, size: number, s: string, color: string, family = 'Fira Sans Condensed', weight = 400) =>
    `<text x="${x}" y="${y}" font-family="${family}" font-size="${size}" font-weight="${weight}" fill="${v(color)}">${esc(s)}</text>`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${total}" viewBox="0 0 ${width} ${total}"><style>${await fonts()}</style>` +
    `<rect width="100%" height="100%" fill="${v('--background')}"/><rect x="${PAD}" y="18" width="${width - PAD * 2}" height="2" fill="${v('--foreground')}"/>` +
    text(PAD, 46, 19, sheet.title, '--foreground', 'Fira Sans', 600) +
    text(PAD, 66, 14, sheet.dates, '--muted-foreground') +
    `<svg x="${PAD}" y="80" width="${width - PAD * 2}" height="${height}" overflow="visible">${body}</svg>` +
    text(PAD, total - 14, 12, `Source: ${sheet.source}`, '--muted-foreground') +
    '</svg>';
  return { svg, width, height: total };
}

export async function toPng(svg: string, width: number, height: number, scale = 2): Promise<Blob> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = Math.round(width * scale);
  c.height = Math.round(height * scale);
  const g = c.getContext('2d')!;
  g.scale(scale, scale);
  g.drawImage(img, 0, 0, width, height);
  return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture could not be drawn.'))), 'image/png'));
}

export function download(name: string, data: Blob | string, type = 'text/plain') {
  const url = URL.createObjectURL(typeof data === 'string' ? new Blob([data], { type }) : data);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
export const fileName = (title: string, dates: string, ext: string) =>
  `${`${title} ${dates}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'chart'}.${ext}`;
export const downloadCsv = (name: string, rows: (string | number | null)[][]) => download(name, `\ufeff${toCsv(rows)}`, 'text/csv;charset=utf-8');
