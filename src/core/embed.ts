// Images for embedding a diagram in Markdown (README files, docs, design notes). The image is served live by the
// `embed` Edge Function, so it always shows the diagram as it is now; wrapping it in a link opens the view-only page.
import { esc, palette, renderCanvasSvg } from './render.ts';
import type { CanvasElement, Theme } from './types.ts';

const n = (v: number) => Math.round(v * 100) / 100;

/** The diagram with a slim footer naming it and saying it opens in DevArt. */
export function embedSvg(elements: CanvasElement[], opts: { title: string; theme: Theme; footer?: boolean }): string {
  const { svg, width, height } = renderCanvasSvg(elements, { theme: opts.theme, background: true, padding: 32 });
  if (opts.footer === false) return svg;
  const p = palette(opts.theme);
  // Images are shrunk to fit the page, so the footer grows with wide diagrams to stay readable.
  const k = Math.max(1, width / 900);
  const fh = 30 * k, fs = 12 * k, pad = 14 * k, charW = fs * 0.6;
  // Narrow diagrams sit centred on a wider image, so the footer always has room.
  const W = Math.max(width, 460);
  const caption = W >= 680 ? 'Open in DevArt to zoom and view full screen ↗' : 'Open in DevArt ↗';
  const titleChars = Math.floor((W - caption.length * charW - pad * 3) / (fs * 0.62));
  const inner = svg.replace('<svg ', `<svg x="${n((W - width) / 2)}" y="0" `);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n(W)} ${n(height + fh)}" width="${n(W)}" height="${n(height + fh)}" font-family="Inter, 'Segoe UI', system-ui, sans-serif">`
    + `<title>${esc(opts.title)}</title><rect width="${n(W)}" height="${n(height)}" fill="${p.bg}"/>${inner}`
    + `<rect x="0" y="${n(height)}" width="${n(W)}" height="${n(fh)}" fill="${p.surface}"/>`
    + `<line x1="0" y1="${n(height)}" x2="${n(W)}" y2="${n(height)}" stroke="${p.muted}" stroke-opacity=".25"/>`
    + `<text x="${n(pad)}" y="${n(height + fh / 2)}" dominant-baseline="central" font-size="${n(fs)}" font-weight="600" fill="${p.fg}">${esc(truncate(opts.title, titleChars))}</text>`
    + `<text x="${n(W - pad)}" y="${n(height + fh / 2)}" dominant-baseline="central" text-anchor="end" font-size="${n(fs)}" fill="${p.muted}">${caption}</text>`
    + `</svg>`;
}

const truncate = (s: string, max: number) => (max < 4 ? '' : s.length > max ? `${s.slice(0, max - 1)}…` : s);

/** A small card shown instead of a diagram that is private or gone, so a document never shows a broken image. */
export function placeholderSvg(kind: 'private' | 'missing', theme: Theme): string {
  const p = palette(theme);
  const [title, line] = kind === 'private'
    ? ['Private DevArt diagram', 'Open it in DevArt to ask the owner for access.']
    : ['Diagram not found', 'It may have been deleted, or the link is wrong.'];
  const lock = kind === 'private'
    ? `<rect x="30" y="42" width="22" height="18" rx="3" fill="none" stroke="${p.muted}" stroke-width="2"/><path d="M35 42v-5a6 6 0 0 1 12 0v5" fill="none" stroke="${p.muted}" stroke-width="2"/>`
    : `<circle cx="41" cy="48" r="11" fill="none" stroke="${p.muted}" stroke-width="2"/><path d="M41 42v7M41 53v.5" stroke="${p.muted}" stroke-width="2" stroke-linecap="round"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 96" width="440" height="96" font-family="Inter, 'Segoe UI', system-ui, sans-serif">`
    + `<title>${title}</title><rect x="0.5" y="0.5" width="439" height="95" rx="10" fill="${p.surface}" stroke="${p.muted}" stroke-opacity=".35"/>${lock}`
    + `<text x="70" y="42" font-size="15" font-weight="600" fill="${p.fg}">${title}</text>`
    + `<text x="70" y="64" font-size="12.5" fill="${p.muted}">${line}</text></svg>`;
}

/** Ready-to-paste snippets for a diagram: a live image linked to the view-only page, and an iframe for viewers that allow one. */
export function embedSnippets(o: { id: string; title: string; appUrl: string; imageBase: string }) {
  const view = `${o.appUrl}/f/${o.id}`;
  const image = `${o.imageBase}/${o.id}.svg`;
  const alt = o.title.replace(/[[\]\n]/g, ' ').trim() || 'Diagram';
  return {
    view_url: view,
    // Images and the viewer are dark unless asked for light.
    image_url: image,
    image_url_light: `${image}?theme=light`,
    interactive_url: `${o.appUrl}/e/${o.id}`,
    markdown: `[![${alt}](${image})](${view})`,
    markdown_light: `[![${alt}](${image}?theme=light)](${view})`,
    // Follows the reader's colour scheme: GitHub and some other viewers switch to the light image in light mode.
    markdown_auto: `<a href="${view}"><picture><source media="(prefers-color-scheme: light)" srcset="${image}?theme=light"><img alt="${esc(alt)}" src="${image}"></picture></a>`,
    iframe: `<iframe src="${o.appUrl}/e/${o.id}" title="${esc(alt)}" width="100%" height="480" style="border:1px solid #2e333c;border-radius:8px" allowfullscreen></iframe>`,
  };
}
