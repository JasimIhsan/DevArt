import test from 'node:test';
import assert from 'node:assert/strict';
import { Resvg } from '@resvg/resvg-js';
import { embedSnippets, embedSvg, placeholderSvg } from '../src/core/embed.ts';
import { diagramSize } from '../src/core/render.ts';
import { TEMPLATES } from '../src/core/templates.ts';
import type { CanvasElement } from '../src/core/types.ts';

const t = TEMPLATES[0];
const els: CanvasElement[] = [{ id: 'd', type: 'diagram', x: 0, y: 0, z: 1, ...diagramSize({ diagramType: t.type, code: t.code }), diagramType: t.type, code: t.code, title: t.name }];

/** Draws the SVG the way an image viewer would; throws on anything malformed. */
const draw = (svg: string) => new Resvg(svg).render();

test('embedSvg draws the diagram with a footer, and without one on request', () => {
  const svg = embedSvg(els, { title: 'Checkout <v2> & more', theme: 'light' });
  assert.match(svg, /Open in DevArt/);
  assert.match(svg, /Checkout &lt;v2&gt; &amp; more/);
  assert.ok(draw(svg).width > 100);
  const bare = embedSvg(els, { title: 'x', theme: 'dark', footer: false });
  assert.doesNotMatch(bare, /Open in DevArt/);
  draw(bare);
});

test('placeholder cards render for private and missing diagrams', () => {
  for (const kind of ['private', 'missing'] as const) for (const theme of ['light', 'dark'] as const) {
    const svg = placeholderSvg(kind, theme);
    assert.equal(draw(svg).width, 440);
  }
  assert.match(placeholderSvg('private', 'light'), /Private DevArt diagram/);
});

test('embedSnippets links the live image to the view-only page', () => {
  const s = embedSnippets({ id: 'abc', title: 'Orders [draft]', appUrl: 'https://app.test', imageBase: 'https://x.test/functions/v1/embed' });
  assert.equal(s.markdown, '[![Orders  draft](https://x.test/functions/v1/embed/abc.svg)](https://app.test/f/abc)');
  assert.equal(s.interactive_url, 'https://app.test/e/abc');
  assert.equal(s.markdown_light, '[![Orders  draft](https://x.test/functions/v1/embed/abc.svg?theme=light)](https://app.test/f/abc)');
  assert.match(s.markdown_auto, /prefers-color-scheme: light\)" srcset="[^"]+\?theme=light"/);
  assert.match(s.iframe, /src="https:\/\/app.test\/e\/abc"/);
});
