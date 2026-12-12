// Bundles the MCP and embed edge functions and the diagram code it shares with the app into one file,
// for deploying without the Supabase CLI's bundler: `npm run mcp:bundle`, then upload dist-mcp/index.js.
import { build } from 'esbuild';

// Two functions: mcp (the MCP server) and embed (live diagram images for Markdown).
for (const [name, out] of [['mcp', 'index.js'], ['embed', 'embed.js']] as const) {
  await build({
    entryPoints: [`supabase/functions/${name}/index.ts`],
    outfile: `dist-mcp/${out}`,
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    target: 'es2022',
    external: ['npm:*'],
    legalComments: 'none',
  });
  console.log(`Wrote dist-mcp/${out}`);
}
