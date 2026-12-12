-- Sharing, like a shared document: a diagram can be shared with people as a viewer or an editor, and its link can be
-- restricted (only people added) or open to anyone with the link, to view or to edit. People without access can ask
-- for it; the owner gets an in-app notification (delivered live through Supabase Realtime) and approves or declines it.
--
-- Link access never makes diagrams searchable: a signed-in person who opens a link gets a share row (via_link), and only
-- share rows open the files table to them. Anonymous visitors can only read through open_file, one known id at a time.

-- ---------- link access ----------
alter table public.files
  add column link_access text not null default 'restricted' check (link_access in ('restricted', 'view', 'edit'));

create index profiles_email on public.profiles (lower(email));

-- ---------- shares ----------
create table public.file_shares (
  file_id uuid not null references public.files (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor')),
  -- True when the person got access by opening the link rather than being added. Changing the link updates these.
  via_link boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (file_id, user_id)
);
create index file_shares_user on public.file_shares (user_id, created_at desc);
alter table public.file_shares enable row level security;

-- Helpers for the policies. Security definer, so the policies on files and file_shares don't recurse into each other.
create function public.owns_file(p_file uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.files f where f.id = p_file and f.owner_id = (select auth.uid()));
$$;
create function public.my_share_role(p_file uuid) returns text
language sql stable security definer set search_path = '' as $$
  select s.role from public.file_shares s where s.file_id = p_file and s.user_id = (select auth.uid());
$$;
revoke all on function public.owns_file(uuid) from public, anon;
revoke all on function public.my_share_role(uuid) from public, anon;
grant execute on function public.owns_file(uuid) to authenticated;
grant execute on function public.my_share_role(uuid) to authenticated;

create policy "file_shares: read own or as owner" on public.file_shares
  for select to authenticated using (user_id = (select auth.uid()) or public.owns_file(file_id));
create policy "file_shares: owner adds" on public.file_shares
  for insert to authenticated with check (public.owns_file(file_id) and user_id <> (select auth.uid()));
create policy "file_shares: owner changes" on public.file_shares
  for update to authenticated using (public.owns_file(file_id)) with check (public.owns_file(file_id));
-- The owner removes people; anyone can remove themselves.
create policy "file_shares: owner or self removes" on public.file_shares
  for delete to authenticated using (user_id = (select auth.uid()) or public.owns_file(file_id));

revoke all on public.file_shares from anon;
grant select, insert, update, delete on public.file_shares to authenticated;

-- ---------- files: shared people can read, editors can edit ----------
create policy "files: read shared" on public.files
  for select to authenticated using (public.my_share_role(id) is not null);
create policy "files: edit shared" on public.files
  for update to authenticated
  using (public.my_share_role(id) = 'editor' or (public.my_share_role(id) is not null and link_access = 'edit'))
  with check (public.my_share_role(id) = 'editor' or (public.my_share_role(id) is not null and link_access = 'edit'));

-- Someone who isn't the owner may change only the title and the drawing.
create function public.files_guard_shared_edit() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select auth.uid()) is not null and (select auth.uid()) is distinct from old.owner_id and (
       new.owner_id is distinct from old.owner_id or new.folder_id is distinct from old.folder_id
    or new.pinned_at is distinct from old.pinned_at or new.deleted_at is distinct from old.deleted_at
    or new.link_access is distinct from old.link_access or new.legacy_id is distinct from old.legacy_id) then
    raise exception 'Only the owner can change that';
  end if;
  return new;
end $$;
create trigger files_guard_shared_edit
  before update on public.files
  for each row execute function public.files_guard_shared_edit();

-- Closing or narrowing the link takes back what the link gave. People added by name keep their access.
create function public.files_link_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.link_access = 'restricted' then
    delete from public.file_shares where file_id = new.id and via_link;
  elsif new.link_access = 'view' then
    update public.file_shares set role = 'viewer' where file_id = new.id and via_link and role <> 'viewer';
  end if;
  return new;
end $$;
revoke all on function public.files_link_changed() from public, anon, authenticated;
create trigger files_link_changed
  after update of link_access on public.files
  for each row when (old.link_access is distinct from new.link_access)
  execute function public.files_link_changed();

-- ---------- access requests ----------
create table public.access_requests (
  id uuid primary key default gen_random_uuid(),
  file_id uuid not null references public.files (id) on delete cascade,
  requester_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('viewer', 'editor')),
  message text check (char_length(message) <= 500),
  status text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index access_requests_one_pending on public.access_requests (file_id, requester_id) where status = 'pending';
alter table public.access_requests enable row level security;
create policy "access_requests: requester or owner reads" on public.access_requests
  for select to authenticated using (requester_id = (select auth.uid()) or public.owns_file(file_id));
-- Requests are only made and answered through request_access and respond_access_request.
revoke all on public.access_requests from anon, authenticated;
grant select on public.access_requests to authenticated;

-- ---------- notifications ----------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('access_request', 'access_granted', 'access_declined', 'shared')),
  file_id uuid references public.files (id) on delete cascade,
  request_id uuid references public.access_requests (id) on delete set null,
  -- Who caused it, and the diagram's title, copied in so the bell can show them without reading other people's profiles.
  actor_name text,
  actor_email text,
  actor_avatar text,
  file_title text,
  role text check (role in ('viewer', 'editor')),
  message text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_user_recent on public.notifications (user_id, created_at desc);
alter table public.notifications enable row level security;
create policy "notifications: read own" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
create policy "notifications: mark own read" on public.notifications
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "notifications: delete own" on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()));
revoke all on public.notifications from anon, authenticated;
grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

-- New notifications reach the browser live. Realtime applies the select policy above, so each person only hears their own.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;

-- Writes a notification, copying in the actor's profile and the file's title.
create function public.notify(p_user uuid, p_kind text, p_file uuid, p_request uuid, p_actor uuid, p_role text, p_message text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.notifications (user_id, kind, file_id, request_id, actor_name, actor_email, actor_avatar, file_title, role, message)
  select p_user, p_kind, p_file, p_request, nullif(p.name, ''), p.email, p.avatar_url, f.title, p_role, p_message
  from public.files f left join public.profiles p on p.id = p_actor
  where f.id = p_file;
end $$;
revoke all on function public.notify(uuid, text, uuid, uuid, uuid, text, text) from public, anon, authenticated;

-- ---------- opening a diagram ----------
-- Returns the diagram and the caller's role in it, or, without access, just { id, role: null, pending }.
-- Null when there is no such diagram. Opening an open link while signed in records the access (a via_link share).
create function public.open_file(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  f public.files;
  r text;
  link_role text;
begin
  select * into f from public.files where id = p_id and deleted_at is null;
  if not found then return null; end if;
  link_role := case f.link_access when 'edit' then 'editor' when 'view' then 'viewer' end;

  if uid = f.owner_id then
    r := 'owner';
  else
    r := (select s.role from public.file_shares s where s.file_id = p_id and s.user_id = uid);
    if link_role is not null then
      -- Anonymous visitors can look, but editing needs an account. So does a session whose account is gone.
      if uid is null or not exists (select 1 from auth.users u where u.id = uid) then
        r := 'viewer';
      elsif r is null then
        insert into public.file_shares (file_id, user_id, role, via_link) values (p_id, uid, link_role, true) on conflict do nothing;
        r := link_role;
      elsif r = 'viewer' and link_role = 'editor' then
        r := 'editor';
      end if;
    end if;
  end if;

  if r is null then
    return jsonb_build_object('id', f.id, 'role', null, 'pending',
      exists (select 1 from public.access_requests a where a.file_id = p_id and a.requester_id = uid and a.status = 'pending'));
  end if;
  return jsonb_build_object(
    'id', f.id, 'title', f.title, 'canvas', f.canvas, 'role', r, 'link_access', f.link_access,
    'owner_name', (select coalesce(nullif(p.name, ''), p.email) from public.profiles p where p.id = f.owner_id),
    'pending', uid is not null and exists (select 1 from public.access_requests a where a.file_id = p_id and a.requester_id = uid and a.status = 'pending'));
end $$;
revoke all on function public.open_file(uuid) from public;
grant execute on function public.open_file(uuid) to anon, authenticated;

-- ---------- asking for access ----------
create function public.request_access(p_file uuid, p_role text, p_message text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  f public.files;
  cur text;
  req uuid;
begin
  if uid is null then raise exception 'Sign in to ask for access'; end if;
  if p_role not in ('viewer', 'editor') then raise exception 'Ask to view or to edit'; end if;
  select * into f from public.files where id = p_file and deleted_at is null;
  if not found then raise exception 'Diagram not found'; end if;
  if f.owner_id = uid then raise exception 'You own this diagram'; end if;
  cur := (select s.role from public.file_shares s where s.file_id = p_file and s.user_id = uid);
  if cur = 'editor' or (cur = 'viewer' and p_role = 'viewer') or f.link_access = 'edit' and p_role = 'editor' and cur is not null then
    raise exception 'You already have that access';
  end if;
  if exists (select 1 from public.access_requests a where a.file_id = p_file and a.requester_id = uid and a.status = 'pending') then
    raise exception 'You already asked. The owner has been notified.';
  end if;
  insert into public.access_requests (file_id, requester_id, role, message)
  values (p_file, uid, p_role, nullif(btrim(left(coalesce(p_message, ''), 500)), ''))
  returning id into req;
  perform public.notify(f.owner_id, 'access_request', p_file, req, uid, p_role, nullif(btrim(left(coalesce(p_message, ''), 500)), ''));
end $$;
revoke all on function public.request_access(uuid, text, text) from public, anon;
grant execute on function public.request_access(uuid, text, text) to authenticated;

-- The owner approves (optionally with a different role) or declines. The requester is notified either way.
create function public.respond_access_request(p_request uuid, p_approve boolean, p_role text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  a public.access_requests;
  give text;
begin
  select * into a from public.access_requests where id = p_request;
  if not found or not exists (select 1 from public.files f where f.id = a.file_id and f.owner_id = uid) then
    raise exception 'Request not found';
  end if;
  if a.status <> 'pending' then raise exception 'This request was already answered'; end if;
  give := coalesce(p_role, a.role);
  if give not in ('viewer', 'editor') then raise exception 'Give view or edit access'; end if;

  update public.access_requests set status = case when p_approve then 'approved' else 'declined' end, resolved_at = now() where id = p_request;
  update public.notifications set read_at = coalesce(read_at, now()) where request_id = p_request and user_id = uid;
  if p_approve then
    insert into public.file_shares (file_id, user_id, role, via_link) values (a.file_id, a.requester_id, give, false)
    on conflict (file_id, user_id) do update set role = excluded.role, via_link = false;
    perform public.notify(a.requester_id, 'access_granted', a.file_id, p_request, uid, give, null);
  else
    perform public.notify(a.requester_id, 'access_declined', a.file_id, p_request, uid, a.role, null);
  end if;
end $$;
revoke all on function public.respond_access_request(uuid, boolean, text) from public, anon;
grant execute on function public.respond_access_request(uuid, boolean, text) to authenticated;

-- ---------- sharing with someone by email ----------
create function public.share_file(p_file uuid, p_email text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  target uuid;
  req uuid;
begin
  if not exists (select 1 from public.files f where f.id = p_file and f.owner_id = uid and f.deleted_at is null) then
    raise exception 'Only the owner can share this diagram';
  end if;
  if p_role not in ('viewer', 'editor') then raise exception 'Share as viewer or editor'; end if;
  select p.id into target from public.profiles p where lower(p.email) = lower(btrim(p_email)) limit 1;
  if target is null then
    raise exception 'No DevArt account uses %. Ask them to sign in to DevArt once, then share again.', btrim(p_email);
  end if;
  if target = uid then raise exception 'You already own this diagram'; end if;

  insert into public.file_shares (file_id, user_id, role, via_link) values (p_file, target, p_role, false)
  on conflict (file_id, user_id) do update set role = excluded.role, via_link = false;
  -- Sharing answers any request they had open.
  update public.access_requests set status = 'approved', resolved_at = now()
  where file_id = p_file and requester_id = target and status = 'pending'
  returning id into req;
  if req is not null then
    update public.notifications set read_at = coalesce(read_at, now()) where request_id = req and user_id = uid;
  end if;
  perform public.notify(target, 'shared', p_file, req, uid, p_role, null);
end $$;
revoke all on function public.share_file(uuid, text, text) from public, anon;
grant execute on function public.share_file(uuid, text, text) to authenticated;

-- ---------- who has access ----------
-- Everyone with access can see who else has it; only the owner sees the open requests.
create function public.file_sharing(p_file uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := auth.uid();
  f public.files;
begin
  select * into f from public.files where id = p_file and deleted_at is null;
  if not found or uid is null or (f.owner_id <> uid and not exists (select 1 from public.file_shares s where s.file_id = p_file and s.user_id = uid)) then
    raise exception 'Diagram not found';
  end if;
  return jsonb_build_object(
    'link_access', f.link_access,
    'is_owner', f.owner_id = uid,
    'members', (
      select coalesce(jsonb_agg(m order by m.rank, m.name), '[]'::jsonb) from (
        select p.id as user_id, coalesce(nullif(p.name, ''), p.email) as name, p.email, p.avatar_url, 'owner' as role, false as via_link, 0 as rank
        from public.profiles p where p.id = f.owner_id
        union all
        select p.id, coalesce(nullif(p.name, ''), p.email), p.email, p.avatar_url, s.role, s.via_link, 1
        from public.file_shares s join public.profiles p on p.id = s.user_id where s.file_id = p_file
      ) m),
    'requests', case when f.owner_id = uid then (
      select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'role', a.role, 'message', a.message, 'created_at', a.created_at,
        'name', coalesce(nullif(p.name, ''), p.email), 'email', p.email, 'avatar_url', p.avatar_url) order by a.created_at), '[]'::jsonb)
      from public.access_requests a join public.profiles p on p.id = a.requester_id
      where a.file_id = p_file and a.status = 'pending') else '[]'::jsonb end);
end $$;
revoke all on function public.file_sharing(uuid) from public, anon;
grant execute on function public.file_sharing(uuid) to authenticated;

-- Diagrams other people shared with the caller, newest activity first.
create function public.shared_with_me() returns table (
  id uuid, title text, canvas jsonb, updated_at timestamptz, created_at timestamptz, role text, link_access text,
  owner_name text, owner_avatar text
)
language sql stable security definer set search_path = '' as $$
  select f.id, f.title, f.canvas, f.updated_at, f.created_at,
    case when f.link_access = 'edit' then 'editor' else s.role end, f.link_access,
    coalesce(nullif(p.name, ''), p.email), p.avatar_url
  from public.file_shares s
  join public.files f on f.id = s.file_id and f.deleted_at is null
  left join public.profiles p on p.id = f.owner_id
  where s.user_id = (select auth.uid())
  order by f.updated_at desc
  limit 300;
$$;
revoke all on function public.shared_with_me() from public, anon;
grant execute on function public.shared_with_me() to authenticated;
