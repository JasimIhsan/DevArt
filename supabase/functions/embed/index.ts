// DevArt embed images: GET /functions/v1/embed/<diagram id>.svg[?theme=light][&footer=0]   (dark unless ?theme=light)
// Returns the diagram as it is right now, for Markdown files and docs: ![…](…/embed/<id>.svg).
//
// Public by design, and it never sees more than an anonymous visitor would: it reads through open_file with the
// anon key, so only diagrams whose link is open ("anyone with the link can view" or "edit") are drawn. Any other
// diagram gets a "private" card, and an unknown one a "not found" card, so a document never shows a broken image.
//
// Deploy: `npm run mcp:bundle` (bundles this too), then `supabase functions deploy embed --no-verify-jwt`.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { embedSvg, placeholderSvg } from '../../../src/core/embed.ts';
import type { CanvasElement, Theme } from '../../../src/core/types.ts';

declare const Deno: { env: { get(k: string): string | undefined }; serve(h: (r: Request) => Response | Promise<Response>): void };

const anon = createClient(Deno.env.get('SUPABASE_URL')!, (Deno.env.get('SUPABASE_ANON_KEY') ?? Deno.env.get('SUPABASE_PUBLISHABLE_KEY'))!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ID = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.svg)?\/?$/i;

function svg(body: string, maxAge: number, status = 200) {
  return new Response(body, {
    status,
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      // Short, so an edited diagram shows up in documents within a minute or so (GitHub's image proxy follows this too).
      'cache-control': `public, max-age=${maxAge}, stale-while-revalidate=${maxAge * 5}`,
      'access-control-allow-origin': '*',
      // An SVG opened on its own can't run anything.
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'",
      'x-content-type-options': 'nosniff',
    },
  });
}

Deno.serve(async (req) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return new Response('Use GET', { status: 405 });
  const url = new URL(req.url);
  // Dark by default; ?theme=light for light pages.
  const theme: Theme = url.searchParams.get('theme') === 'light' ? 'light' : 'dark';
  const id = ID.exec(url.pathname)?.[1];
  if (!id) return svg(placeholderSvg('missing', theme), 300, 404);

  const { data, error } = await anon.rpc('open_file', { p_id: id });
  if (error) {
    console.error(error);
    return svg(placeholderSvg('missing', theme), 30, 500);
  }
  if (!data) return svg(placeholderSvg('missing', theme), 300, 404);
  const f = data as { role: string | null; title?: string; canvas?: CanvasElement[] };
  if (!f.role) return svg(placeholderSvg('private', theme), 30);
  return svg(embedSvg(f.canvas ?? [], { title: f.title ?? 'Diagram', theme, footer: url.searchParams.get('footer') !== '0' }), 60);
});
