#!/usr/bin/env bash
# One command to ship the backend: check the code, apply pending database migrations, deploy the MCP Edge Function,
# and verify what is live.
#
#   npm run supabase:deploy                 # check, migrate, deploy, verify
#   npm run supabase:deploy -- --dry-run    # check, and show what would change; changes nothing
#   npm run supabase:deploy -- --db         # only the database migrations
#   npm run supabase:deploy -- --function   # only the MCP function
#   npm run supabase:deploy -- --skip-checks
#
# Sign in once (either works):
#   SUPABASE_ACCESS_TOKEN=sbp_...           # from https://supabase.com/dashboard/account/tokens
#   npx supabase@latest login
# Applying migrations also needs the database password (Project Settings > Database), as SUPABASE_DB_PASSWORD.
# Optional: SUPABASE_PROJECT_REF (defaults to the linked project), DEVART_TOKEN (a token from the app's
# "Connect to Claude" dialog) to also test the live MCP tools, APP_URL to set the function's link base.
set -euo pipefail
cd "$(dirname "$0")/.."

CLI="supabase@3.1.0"
DO_DB=1; DO_FN=1; DRY=0; CHECKS=1
for arg in "$@"; do
  case "$arg" in
    --db) DO_FN=0 ;;
    --function) DO_DB=0 ;;
    --dry-run) DRY=1 ;;
    --skip-checks) CHECKS=0 ;;
    -h|--help) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32mok\033[0m  %s\n' "$*"; }
die()  { printf '\n\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
sb()   { npx --yes "$CLI" "$@"; }

# ---------- project ----------
REF="${SUPABASE_PROJECT_REF:-}"
if [ -z "$REF" ] && [ -f supabase/.temp/linked-project.json ]; then REF="$(node -p "require('./supabase/.temp/linked-project.json').ref")"; fi
[ -n "$REF" ] || die "No project. Set SUPABASE_PROJECT_REF to the id in your dashboard URL."
URL="https://$REF.supabase.co/functions/v1/mcp"
echo "Project: $REF${SUPABASE_ACCESS_TOKEN:+ (using SUPABASE_ACCESS_TOKEN)}"

# ---------- 1. check the code ----------
if [ "$CHECKS" = 1 ]; then
  say "Checking the code"
  npm run --silent typecheck && ok "typecheck"
  npm test --silent 2>&1 | grep -E '^ℹ (tests|pass|fail)' | tr '\n' ' ' | sed 's/^/    /'; echo
  npm test --silent >/dev/null 2>&1 || die "Tests fail. Fix them first, or pass --skip-checks."
  ok "tests"
fi

# ---------- sign in ----------
say "Checking the Supabase sign-in"
if ! sb projects list >/dev/null 2>&1; then
  die "Not signed in to Supabase. Create a token at https://supabase.com/dashboard/account/tokens and run:
       SUPABASE_ACCESS_TOKEN=sbp_... npm run supabase:deploy
     (or run: npx supabase@latest login)"
fi
ok "signed in"

# ---------- 2. database migrations ----------
if [ "$DO_DB" = 1 ]; then
  say "Database migrations"
  ls supabase/migrations/*.sql >/dev/null 2>&1 || die "No migrations in supabase/migrations."
  PW=()
  [ -z "${SUPABASE_DB_PASSWORD:-}" ] || PW=(--password "$SUPABASE_DB_PASSWORD")
  sb link --project-ref "$REF" ${PW[@]+"${PW[@]}"} >/dev/null 2>&1 || die "Could not link project $REF. Check the project id and your access."
  echo "Pending migrations (what \`db push\` would apply):"
  # --dry-run lists them without applying. A mismatch between local and remote history shows up here, not in production.
  sb db push --linked --dry-run ${PW[@]+"${PW[@]}"} 2>&1 | sed 's/^/    /' || die "Could not read the migration history. Is SUPABASE_DB_PASSWORD set and correct?"
  if [ "$DRY" = 0 ]; then
    # --yes: the CLI asks before changing production, and this script (and CI) cannot answer. Running it is the consent.
    sb db push --linked --yes ${PW[@]+"${PW[@]}"} 2>&1 | sed 's/^/    /'
    ok "migrations applied"
  else
    echo "    (dry run: nothing applied)"
  fi
fi

# ---------- 3. the MCP function ----------
if [ "$DO_FN" = 1 ]; then
  say "MCP Edge Function"
  npm run --silent mcp:bundle >/dev/null && ok "bundled ($(wc -c < dist-mcp/index.js | tr -d ' ') bytes)"
  if [ "$DRY" = 1 ]; then
    echo "    (dry run: not deployed)"
  else
    WORK="$(mktemp -d)"; trap 'rm -rf "$WORK"' EXIT
    mkdir -p "$WORK/supabase/functions/mcp"
    # The bundle has the diagram code from src/core inlined, so the CLI has no imports to resolve.
    cp dist-mcp/index.js "$WORK/supabase/functions/mcp/index.ts"
    cp supabase/config.toml "$WORK/supabase/config.toml"
    # The token is a DevArt token, not a Supabase JWT, so JWT verification stays off.
    (cd "$WORK" && sb functions deploy mcp --no-verify-jwt --use-api --yes --project-ref "$REF") 2>&1 | sed 's/^/    /'
    ok "function deployed"
    # embed serves public images of diagrams whose link is open, so it takes no token either.
    mkdir -p "$WORK/supabase/functions/embed"
    cp dist-mcp/embed.js "$WORK/supabase/functions/embed/index.ts"
    (cd "$WORK" && sb functions deploy embed --no-verify-jwt --use-api --yes --project-ref "$REF") 2>&1 | sed 's/^/    /'
    ok "embed function deployed"
    if [ -n "${APP_URL:-}" ]; then sb secrets set "APP_URL=$APP_URL" --project-ref "$REF" >/dev/null 2>&1 && ok "APP_URL set"; fi
  fi
fi

# ---------- 4. verify what is live ----------
if [ "$DRY" = 0 ] && [ "$DO_FN" = 1 ]; then
  say "Verifying $URL"
  CODE=""
  for _ in 1 2 3 4 5 6; do   # a new version can take a few seconds to start serving
    CODE="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$URL" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' || true)"
    [ "$CODE" = 401 ] && break; sleep 3
  done
  [ "$CODE" = 401 ] || die "Expected 401 without a token, got '$CODE'. The function may not be running; check the logs in the dashboard (Edge Functions > mcp)."
  ok "responds, and refuses a request without a token (401)"
  EMBED="https://$REF.supabase.co/functions/v1/embed/00000000-0000-4000-8000-000000000000.svg"
  ECT="$(curl -s -o /dev/null -w '%{http_code} %{content_type}' "$EMBED" || true)"
  case "$ECT" in "404 image/svg+xml"*) ok "embed answers with an SVG card for an unknown diagram" ;; *) die "embed: expected '404 image/svg+xml' for an unknown diagram, got '$ECT'." ;; esac
  if [ -n "${DEVART_TOKEN:-}" ]; then
    TOOLS="$(curl -s -X POST "$URL" -H "Authorization: Bearer $DEVART_TOKEN" -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')"
    for t in export_schema check_schema import_sql create_diagram; do
      printf '%s' "$TOOLS" | grep -q "\"$t\"" || die "Live function is missing the tool $t. Response: ${TOOLS:0:200}"
    done
    ok "live tools include export_schema, check_schema, import_sql"
  else
    echo "    (set DEVART_TOKEN to also test the live tools)"
  fi
fi

say "Done$([ "$DRY" = 1 ] && echo ' (dry run)')"
