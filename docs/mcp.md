# Connect Claude to DevArt (MCP)

DevArt has an [MCP](https://modelcontextprotocol.io) server. Once connected, Claude Code (or any MCP client) can list, read, draw and edit **your** diagrams for you: "draw the architecture of our checkout system", "add a Redis cache between the API and the database", "what does the payments diagram show?"

It works with your DevArt account. Claude only ever sees and changes the diagrams of the person who created the token.

## Connect Claude Code

1. Sign in to DevArt, open the avatar menu (top right) and choose **Connect to Claude**.
2. Name the token (for example "Claude Code on my laptop") and press **Create token**.
3. **Copy the token now.** It is shown once. DevArt stores only a hash, so it can't be recovered. If you lose it, revoke it and create another.
4. Run the command shown in the dialog in your terminal:

   ```bash
   claude mcp add --transport http devart https://cjqqnlwxmvyszyxuhmko.supabase.co/functions/v1/mcp \
     --header "Authorization: Bearer dva_your_token_here"
   ```

5. Start Claude Code and run `/mcp`. `devart` should show as connected.

### Share the setup with a team (project `.mcp.json`)

Don't commit the token. Put it in an environment variable and reference it:

```json
{
  "mcpServers": {
    "devart": {
      "type": "http",
      "url": "https://cjqqnlwxmvyszyxuhmko.supabase.co/functions/v1/mcp",
      "headers": { "Authorization": "Bearer ${DEVART_TOKEN}" }
    }
  }
}
```

Each person creates their own token and sets `DEVART_TOKEN` in their shell. Every token belongs to one person, and Claude works only on that person's own diagrams. To work together, share a diagram from the Share button in DevArt.

### Other MCP clients

Any client that supports remote (streamable HTTP) MCP servers works. Use the URL above and send the header `Authorization: Bearer <token>`. Clients that only support OAuth or stdio servers can't connect yet.

## What Claude can do

| Tool | What it does |
| --- | --- |
| `get_syntax_guide` | Returns the diagram syntax and examples for `architecture`, `flowchart`, `erd`, `docdb`, `sequence` or `bpmn`. Claude reads this first. |
| `list_templates` | Lists the ready-made example diagrams. |
| `list_diagrams` | Lists your diagrams, pinned first and then newest, with links and the folder each is in. Can list one folder, with or without its subfolders. |
| `search_diagrams` | Finds diagrams whose title or code contains some text, such as a table or service name. Can be limited to a folder, a diagram type or pinned diagrams. |
| `get_diagram` | Returns a diagram's title, folder and code. |
| `create_diagram` | Creates a diagram from code and returns its link. With `embed: true` it also opens a view-only link and returns Markdown to paste into a document. `folder_id` puts it in a folder. |
| `update_diagram` | Replaces a diagram's code and/or renames it. |
| `share_diagram` | Returns Markdown that shows a live image of a diagram in a document, and opens its link to view-only (or makes it private again). |
| `move_diagrams` | Moves up to 100 diagrams into a folder, or to the top level. |
| `pin_diagram` | Pins a diagram so it is listed first, or unpins it. |
| `list_folders` | Lists your folders as a tree, with each one's path, icon, colour, pin and how many diagrams it holds. |
| `create_folder` | Creates a folder at the top level or inside another, with an optional icon and colour. |
| `update_folder` | Renames a folder, moves it into another folder or to the top level, changes its icon or colour, or pins it. |
| `delete_folder` | Deletes a folder. Its diagrams and subfolders move up a level; nothing inside is deleted. |
| `delete_diagram` | Removes a diagram from your list. It is only marked deleted, so it can be restored from the database. |
| `render_diagram` | Renders a diagram, or unsaved code, to SVG to check how it looks. |
| `export_schema` | Turns a database design (`erd` or `docdb`) into SQL, PostgreSQL, MySQL, SQLite, JavaScript, TypeScript, Prisma, Drizzle, TypeORM, Mongoose or JSON Schema. Can export only some tables. |
| `check_schema` | Reviews a database design for missing primary keys, mismatched key types, reserved words, and many-to-many relationships that need a join table. |
| `import_sql` | Reads `CREATE TABLE` statements into a new relational design, or adds them to an existing one. |

Code with errors is rejected and nothing is saved, so a mistake never leaves a broken diagram behind. Claude gets the error messages and can fix its code.

### Try it

> Design a database for a library: books, authors, members and loans. Make books and authors many-to-many, then give me the PostgreSQL.

> Use the devart MCP to draw a microservices architecture for an online shop: web and mobile apps, an API gateway, orders, payments and users services, each with its own database. Then show me the link.

> Open my "Checkout" diagram, add a Redis cache between the orders service and its database, and save it.

## Things to know

- **Reload the editor after Claude edits an open diagram.** The editor saves its whole canvas, so if a diagram is open in a browser tab while Claude changes it, the tab's next save can overwrite Claude's change. Close the tab or reload it before editing by hand.
- **Diagrams drawn by hand** (shapes, arrows and text placed on the canvas) can be listed, but Claude only edits the *diagram code* part. Diagrams created in DevArt's visual editor are stored as code, so those work.
- **Limits:** diagram code up to 100,000 characters, 10 active tokens per account.

## Revoke access

Open **Connect to Claude** again and press **Revoke** next to a token. It stops working immediately. Revoke a token if it was pasted somewhere it shouldn't be, or when you stop using that computer.

## Security

- A token is as powerful as you are, for diagrams only. It can't read your profile or anything outside DevArt.
- Tokens are random 192-bit values stored as SHA-256 hashes. The database never exposes the hash to the browser.
- The server uses the Supabase service role key (which bypasses row level security), so every query is explicitly limited to the token owner's diagrams. Keep that rule in any new tool; see the comment at the top of `supabase/functions/mcp/index.ts`.

## For maintainers: deploy the server

The MCP server is a Supabase Edge Function in `supabase/functions/mcp`. It imports the diagram parser and renderer from `src/core`, so Claude draws with exactly the same engine as the editor.

1. Create a Supabase access token at <https://supabase.com/dashboard/account/tokens> and find your database password under Project Settings > Database. Then one command checks the code, applies pending migrations (including `api_tokens` and `create_api_token`), deploys the function with JWT verification off (the token is not a Supabase JWT), and verifies it is live:

   ```bash
   SUPABASE_ACCESS_TOKEN=sbp_... SUPABASE_DB_PASSWORD=... npm run supabase:deploy
   ```

   `npm run supabase:check` does the same checks and shows which migrations are pending, but changes nothing. Add `-- --db` or `-- --function` to do only one half, and `DEVART_TOKEN=dva_...` to also test the live tools. It runs the Supabase CLI through `npx`, so nothing has to be installed. The migration files are named with the versions recorded in the hosted project, so `db push` sees nothing to re-apply.
2. Without the CLI, run `npm run mcp:bundle` and deploy `dist-mcp/index.js` as the function's entry file from the dashboard.
3. Optional: set the `APP_URL` secret (`supabase secrets set APP_URL=https://your-domain`) so links Claude returns point at your domain. It defaults to `https://devart.jasimihsan.in`.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to Edge Functions automatically.

### Deploy automatically (GitHub Actions)

`.github/workflows/supabase.yml` does the same thing on every push, so nobody has to remember to run it:

| When | What happens |
| --- | --- |
| A pull request touches `supabase/`, `src/core/` or the deploy tools | Typecheck and tests, build the function, and apply **every migration to a brand new local database** (`npm run supabase:migrations`), checking that tables exist, row level security is on, and anonymous visitors can't read diagrams. Nothing touches production. Run the same check yourself with `npm run supabase:migrations` (needs Docker; it uses its own temporary project and ports, so it never disturbs a local Supabase you already have). |
| Merge to `main` (same paths) | The same checks, then the **production** deploy: apply pending migrations, deploy the function with JWT verification off, and confirm it answers (a `401` without a token). |
| Actions > Supabase > Run workflow, from `main` | The same deploy by hand. Tick **Dry run** to list what would change without changing anything. |

Set it up once under **Settings > Secrets and variables > Actions**:

| Name | Kind | Value |
| --- | --- | --- |
| `SUPABASE_ACCESS_TOKEN` | secret | A token from <https://supabase.com/dashboard/account/tokens> |
| `SUPABASE_DB_PASSWORD` | secret | Project Settings > Database |
| `DEVART_TOKEN` | secret, optional | A token from the app's **Connect to Claude** dialog. With it, each deploy also calls the live function and checks the new tools are there. |
| `SUPABASE_PROJECT_REF` | variable, optional | The project id. Defaults to the DevArt project. |
| `APP_URL` | variable, optional | The link base the function returns |

Then, under **Settings > Environments**, open (or create) **production** and add yourself as a **required reviewer**, so each deploy waits for your approval. Under **Settings > Branches**, require the `Check the code` and `Migrations apply to a new database` checks on `main`, so a broken migration can't be merged.

Things to know:

- Migrations only move forward. Add a new file in `supabase/migrations/` (named like `20261201093000_add_teams.sql`) and never edit one that has been merged. If the hosted project has a migration the repository doesn't, the deploy stops instead of guessing.
- Two deploys never run at once, and a running one is never cancelled halfway through a migration.
- GitHub's runners only have IPv4. The deploy uses Supabase's connection pooler (which supports it), but if it fails with "network is unreachable", enable the IPv4 add-on for the project.
- The workflow only runs for changes under the paths above. A documentation-only change doesn't deploy anything.

### Check it works

```bash
curl -s https://cjqqnlwxmvyszyxuhmko.supabase.co/functions/v1/mcp \
  -H "Authorization: Bearer dva_your_token_here" -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

A list of tools means it works. `401` means the token is missing, wrong or revoked.

## Diagrams in Markdown files

Ask Claude to put a diagram in a document ("add the checkout flow to docs/checkout.md") and it creates the diagram with `embed: true` and pastes a live image (dark by default) instead of a Mermaid block:

```markdown
[![Checkout flow](https://<project>.supabase.co/functions/v1/embed/<id>.svg)](https://devart.jasimihsan.in/f/<id>)
```

- **The image is live.** It is drawn from the diagram on every request (cached for about a minute), so when the diagram changes in DevArt or through `update_diagram`, every document showing it updates. Nothing in the document needs editing.
- **Clicking it opens the diagram in DevArt**, view only: pan, zoom, fit and full screen. Signed-out visitors can look too.
- **Only the owner can edit.** The link is set to "anyone with the link can view". A teammate who wants to edit presses **Request edit access**. The owner gets a notification in DevArt and approves or declines it there.
- **Private diagrams stay private.** A diagram whose link is restricted shows a "Private DevArt diagram" card instead of the picture. That includes your own diagrams, because image requests carry no sign-in.
- **Dark by default.** Images and the viewer start dark. For a light image add `?theme=light` (`markdown_light` in the tool's answer), or use `markdown_auto`, a `<picture>` that GitHub switches to light for readers in light mode. The viewer has a sun/moon button to switch, and `/e/<id>?theme=light` opens it light. `?footer=0` removes the "Open in DevArt" strip.
- **Interactive embeds:** where a viewer allows embedded pages (MDX, Docusaurus, Notion, Obsidian), use the `iframe` snippet. It loads `/e/<id>`, a view-only canvas with zoom and full screen. GitHub and most Markdown previews don't allow iframes, so the image is the default.
