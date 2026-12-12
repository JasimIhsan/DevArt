#!/usr/bin/env bash
# Proves the migrations are safe to ship: the file names are well formed, every migration applies to a brand new
# database in order, and the result is what the app expects (tables exist, row level security is on, anonymous
# visitors can't read anyone's diagrams). It starts a throwaway local Supabase in Docker and removes it afterwards.
#
#   npm run supabase:migrations
#
# Needs Docker and psql. Used by the "Supabase" GitHub workflow on every pull request and before each production deploy.
set -euo pipefail
cd "$(dirname "$0")/.."

CLI="supabase@3.1.0"
# A project of its own, on ports of its own, so this never touches (or collides with) a local Supabase you already have
# running, and doesn't need the Google sign-in settings from supabase/config.toml. Postgres 17 matches production.
BASE="${MIGCHECK_PORT_BASE:-55420}"
DB="postgresql://postgres:postgres@127.0.0.1:$((BASE + 2))/postgres"
WORK="$(mktemp -d)"
say()  { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32mok\033[0m  %s\n' "$*"; }
die()  { printf '\n\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }
sb()   { npx --yes "$CLI" --workdir "$WORK" "$@"; }
q()    { psql "$DB" -v ON_ERROR_STOP=1 -X -q -At "$@"; }

command -v docker >/dev/null || die "Docker is needed to start a local Supabase."
command -v psql   >/dev/null || die "psql is needed to check the result."

say "Migration files"
shopt -s nullglob
files=(supabase/migrations/*.sql)
[ "${#files[@]}" -gt 0 ] || die "No migrations in supabase/migrations."
prev=""
for f in "${files[@]}"; do
  base="$(basename "$f")"
  [[ "$base" =~ ^[0-9]{14}_[a-z0-9_]+\.sql$ ]] || die "$base: names look like 20261110045355_describe_the_change.sql (14-digit version, then lowercase words)."
  version="${base%%_*}"
  [ "$version" != "$prev" ] || die "$base: two migrations share the version $version."
  [[ "$version" > "$prev" ]] || die "$base: versions must be increasing."
  prev="$version"
done
ok "${#files[@]} migrations, names well formed and in order"

say "Fresh database"
mkdir -p "$WORK/supabase"
cp -R supabase/migrations "$WORK/supabase/migrations"
cat > "$WORK/supabase/config.toml" <<TOML
project_id = "devart-migcheck"

[api]
port = $((BASE + 1))

[db]
port = $((BASE + 2))
shadow_port = $((BASE))
major_version = 17

[auth]
site_url = "http://localhost:5173"
TOML
trap 'sb stop --no-backup >/dev/null 2>&1 || true; rm -rf "$WORK"' EXIT
# Only what the migrations need: Postgres and Auth (they reference auth.users).
# Starting applies the migrations too, so a migration with an error stops it here. Image downloads are retried once,
# because public registries sometimes rate-limit shared build machines.
for attempt in 1 2; do
  started="$(sb start -x studio,imgproxy,mailpit,logflare,vector,edge-runtime,realtime,storage-api,supavisor,postgres-meta 2>&1 | grep -v "Pulling\|Waiting\|Download\|Digest\|Status:\|Pull complete\|Verifying\|Extracting\|Retrying" || true)"
  [ "$(docker ps -q --filter name=supabase_db_devart-migcheck | wc -l | tr -d ' ')" = "1" ] && break
  if [ "$attempt" = 1 ] && printf '%s' "$started" | grep -qiE "toomanyrequests|rate exceeded|TLS handshake|i/o timeout|connection reset|EOF|503"; then
    echo "    the image download was refused or interrupted; trying once more in 20 seconds"
    sb stop --no-backup >/dev/null 2>&1 || true
    sleep 20
    continue
  fi
  printf '%s\n' "$started" | tail -15 >&2
  die "The local Supabase did not start. If a migration has an error (see the SQL error above), fix that migration, or add a new one that corrects it."
done
ok "local Postgres 17 started on port $((BASE + 2))"
sb db reset >/dev/null 2>&1 || { sb db reset; die "A migration failed to apply to a new database (output above)."; }
ok "every migration applies, in order, to a new database"

say "What the app expects"
for t in profiles files api_tokens folders file_shares access_requests notifications; do
  [ "$(q -c "select to_regclass('public.$t') is not null")" = "t" ] || die "public.$t does not exist after the migrations."
done
ok "tables: profiles, files, api_tokens, folders, file_shares, access_requests, notifications"
bare="$(q -c "select string_agg(relname, ', ') from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity")"
[ -z "$bare" ] || die "Row level security is off for: $bare. Every public table must enable it."
ok "row level security is on for every public table"
[ "$(q -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'create_api_token'")" = "1" ] || die "The create_api_token function is missing."
ok "create_api_token exists"
[ "$(q -c "select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'delete_folder'")" = "1" ] || die "The delete_folder function is missing."
ok "delete_folder exists"
say "Who can see what"
# Two real users, one with a diagram and a token, then look through each identity's eyes.
U1="11111111-1111-4111-8111-111111111111"; U2="22222222-2222-4222-8222-222222222222"
q -c "insert into auth.users (id, email) values ('$U1', 'owner@example.test'), ('$U2', 'other@example.test')" >/dev/null
q -c "insert into public.files (owner_id, title) values ('$U1', 'private diagram')" >/dev/null
# Runs SQL as the anonymous role or as a signed-in user, inside a transaction that is rolled back. Prints the last result.
as_anon() { printf 'begin;\nset local role anon;\n%s\nrollback;\n' "$1" | q; }
as_user() { printf "begin;\nset local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true) \\\\g /dev/null\n%s\nrollback;\n" "$1" "$2" | q | tail -1; }
expect() { [ "$2" = "$3" ] || die "$1: expected '$3' but got '$2'."; ok "$1"; }

expect "anonymous visitors see no diagrams"          "$(as_anon 'select count(*) from public.files;' | tail -1)" "0"
expect "the owner sees their diagram"                "$(as_user "$U1" 'select count(*) from public.files;')" "1"
expect "another user does not see it"                "$(as_user "$U2" 'select count(*) from public.files;')" "0"
expect "another user cannot change it"               "$(as_user "$U2" "with u as (update public.files set title = 'hacked' returning 1) select count(*) from u;")" "0"
expect "another user cannot delete it"               "$(as_user "$U2" 'with d as (delete from public.files returning 1) select count(*) from d;')" "0"
if as_user "$U2" "insert into public.files (owner_id, title) values ('$U1', 'planted');" >/dev/null 2>&1; then die "A user could create a diagram owned by someone else."; fi
ok "another user cannot plant a diagram in someone else's account"
if as_anon "select count(*) from public.api_tokens;" >/dev/null 2>&1; then die "The anon role can read api_tokens."; fi
ok "anonymous visitors cannot touch the token table"
if as_anon "select public.create_api_token('x');" >/dev/null 2>&1; then die "The anon role can create API tokens."; fi
ok "anonymous visitors cannot create tokens"
if as_user "$U1" "select token_hash from public.api_tokens;" >/dev/null 2>&1; then die "A signed-in user can read token hashes."; fi
ok "token hashes cannot be read even by their owner"
# Creating a token has to be kept (not rolled back), so it can be looked for afterwards.
printf "begin;\nset local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true) \\\\g /dev/null\nselect count(*) from public.create_api_token('ci');\ncommit;\n" "$U1" | q >/dev/null || die "A signed-in user could not create a token."
expect "a token is created for the signed-in user"   "$(q -c "select count(*) from public.api_tokens where owner_id = '$U1'")" "1"
expect "another user cannot see that token"          "$(as_user "$U2" 'select count(*) from public.api_tokens;')" "0"


say "Folders"
F1="33333333-3333-4333-8333-333333333333"; F2="44444444-4444-4444-8444-444444444444"
q -c "insert into public.folders (id, owner_id, name) values ('$F1', '$U1', 'Work'), ('$F2', '$U1', 'Nested')" >/dev/null
q -c "update public.folders set parent_id = '$F1' where id = '$F2'" >/dev/null
q -c "update public.files set folder_id = '$F2' where owner_id = '$U1'" >/dev/null
expect "the owner sees their folders"                "$(as_user "$U1" 'select count(*) from public.folders;')" "2"
expect "another user does not see them"              "$(as_user "$U2" 'select count(*) from public.folders;')" "0"
if as_anon "select count(*) from public.folders;" >/dev/null 2>&1; then die "The anon role can read folders."; fi
ok "anonymous visitors cannot touch the folders table"
if q -c "update public.folders set parent_id = '$F2' where id = '$F1'" >/dev/null 2>&1; then die "A folder could be moved inside its own subfolder."; fi
ok "a folder cannot be moved inside its own subfolder"
if as_user "$U2" "insert into public.folders (owner_id, parent_id, name) values ('$U2', '$F1', 'sneaky');" >/dev/null 2>&1; then die "A user could create a folder inside someone else's folder."; fi
ok "another user cannot add a folder inside someone else's folder"
q -c "insert into public.files (owner_id, title) values ('$U2', 'theirs')" >/dev/null
if q -c "update public.files set folder_id = '$F1' where owner_id = '$U2'" >/dev/null 2>&1; then die "A diagram could be put in another user's folder."; fi
ok "a diagram cannot be put in another user's folder"
expect "another user cannot delete a folder"         "$(as_user "$U2" "select count(*) from (select public.delete_folder('$F2')) x;" 2>/dev/null || echo refused)" "refused"
before="$(q -c "select updated_at from public.files where owner_id = '$U1'")"
printf "begin;\nset local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true) \\\\g /dev/null\nselect public.delete_folder('%s');\ncommit;\n" "$U1" "$F2" | q >/dev/null || die "The owner could not delete their folder."
expect "deleting a folder moves its diagrams up"     "$(q -c "select folder_id from public.files where owner_id = '$U1'")" "$F1"
expect "moving a diagram does not change last modified" "$(q -c "select updated_at from public.files where owner_id = '$U1'")" "$before"

say "Sharing"
# Runs SQL as a signed-in user and keeps the result (commits). Prints the last result.
as_user_keep() { printf "begin;\nset local role authenticated;\nselect set_config('request.jwt.claims', '{\"sub\":\"%s\",\"role\":\"authenticated\"}', true) \\\\g /dev/null\n%s\ncommit;\n" "$1" "$2" | q | tail -1; }
U3="55555555-5555-4555-8555-555555555555"
q -c "insert into auth.users (id, email) values ('$U3', 'third@example.test')" >/dev/null
FILE="$(q -c "insert into public.files (owner_id, title) values ('$U1', 'shared diagram') returning id" | head -1)"
expect "a stranger cannot open a restricted diagram" "$(as_user "$U3" "select open_file('$FILE')->>'role' is null;")" "t"
expect "anonymous visitors cannot open it either"    "$(as_anon "select open_file('$FILE')->>'role' is null;" | tail -1)" "t"
as_user_keep "$U1" "select public.share_file('$FILE', 'OTHER@example.test', 'viewer');" >/dev/null || die "The owner could not share by email."
expect "a viewer can read the diagram"               "$(as_user "$U2" "select count(*) from public.files where id = '$FILE';")" "1"
expect "a viewer cannot change it"                   "$(as_user "$U2" "with u as (update public.files set title = 'x' where id = '$FILE' returning 1) select count(*) from u;")" "0"
expect "being shared notifies them"                  "$(q -c "select count(*) from public.notifications where user_id = '$U2' and kind = 'shared'")" "1"
as_user_keep "$U2" "select public.request_access('$FILE', 'editor', 'please');" >/dev/null || die "A viewer could not ask to edit."
expect "asking for access notifies the owner"        "$(q -c "select count(*) from public.notifications where user_id = '$U1' and kind = 'access_request'")" "1"
if as_user "$U3" "select public.respond_access_request((select id from public.access_requests limit 1), true);" >/dev/null 2>&1; then die "Someone other than the owner answered a request."; fi
ok "only the owner can answer a request"
REQ="$(q -c "select id from public.access_requests where requester_id = '$U2' and status = 'pending'")"
as_user_keep "$U1" "select public.respond_access_request('$REQ', true);" >/dev/null || die "The owner could not approve the request."
expect "approving makes them an editor"              "$(q -c "select role from public.file_shares where file_id = '$FILE' and user_id = '$U2'")" "editor"
expect "the requester hears back"                    "$(q -c "select count(*) from public.notifications where user_id = '$U2' and kind = 'access_granted'")" "1"
expect "an editor can change the drawing"            "$(as_user "$U2" "with u as (update public.files set title = 'edited' where id = '$FILE' returning 1) select count(*) from u;")" "1"
if as_user "$U2" "update public.files set link_access = 'edit' where id = '$FILE';" >/dev/null 2>&1; then die "An editor could change the link setting."; fi
ok "an editor cannot change the link setting"
expect "an editor cannot remove the owner's access"  "$(as_user "$U2" "with d as (delete from public.file_shares where user_id = '$U1' returning 1) select count(*) from d;")" "0"
expect "nobody reads someone else's notifications"   "$(as_user "$U3" 'select count(*) from public.notifications;')" "0"
q -c "update public.files set link_access = 'view' where id = '$FILE'" >/dev/null
expect "an open link is not searchable"              "$(as_user "$U3" "select count(*) from public.files where id = '$FILE';")" "0"
expect "anonymous visitors can view by link"         "$(as_anon "select open_file('$FILE')->>'role';" | tail -1)" "viewer"
expect "opening the link gives view access"          "$(as_user_keep "$U3" "select open_file('$FILE')->>'role';")" "viewer"
expect "a session whose account is gone can still view" "$(as_user "99999999-9999-4999-8999-999999999999" "select open_file('$FILE')->>'role';")" "viewer"
expect "and it lists in shared with me"              "$(as_user "$U3" "select count(*) from public.shared_with_me();")" "1"
q -c "update public.files set link_access = 'restricted' where id = '$FILE'" >/dev/null
expect "closing the link takes that access back"     "$(q -c "select count(*) from public.file_shares where file_id = '$FILE' and user_id = '$U3'")" "0"
expect "people added by name keep theirs"            "$(q -c "select count(*) from public.file_shares where file_id = '$FILE' and user_id = '$U2'")" "1"
expect "notifications are published live"           "$(q -c "select count(*) from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'notifications'")" "1"

say "Migrations are safe to ship"
