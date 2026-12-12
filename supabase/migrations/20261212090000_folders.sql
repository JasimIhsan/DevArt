-- Folders for organizing diagrams on the home page. Folders can hold diagrams and other folders, have an optional
-- Lucide icon and a color, and can be pinned. Diagrams can be pinned too. Every row is private to its owner.

-- ---------- folders ----------
create table public.folders (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  parent_id uuid,
  name text not null check (char_length(btrim(name)) between 1 and 80),
  -- A Lucide icon name in kebab case, such as "folder" or "git-branch". The app keeps the list it offers.
  icon text not null default 'folder' check (icon ~ '^[a-z0-9-]{1,40}$'),
  color text not null default 'slate'
    check (color in ('slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink')),
  pinned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, owner_id),
  -- The owner is part of the key, so a folder can only sit inside a folder of the same owner.
  -- Deleting a parent never deletes what is inside: delete_folder moves the contents up first, and this is the backstop.
  foreign key (parent_id, owner_id) references public.folders (id, owner_id) on delete set null (parent_id)
);
create index folders_owner_parent on public.folders (owner_id, parent_id);
alter table public.folders enable row level security;

create policy "folders: read own" on public.folders
  for select to authenticated using (owner_id = (select auth.uid()));
create policy "folders: create own" on public.folders
  for insert to authenticated with check (owner_id = (select auth.uid()));
create policy "folders: update own" on public.folders
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
create policy "folders: delete own" on public.folders
  for delete to authenticated using (owner_id = (select auth.uid()));

revoke all on public.folders from anon;
grant select, insert, update, delete on public.folders to authenticated;

create trigger folders_touch_updated_at
  before update on public.folders
  for each row execute function public.touch_updated_at();

-- A folder can't be moved inside itself or one of its own subfolders, and nesting stops at 20 levels.
create function public.folders_check_parent() returns trigger
language plpgsql set search_path = '' as $$
declare
  cur uuid := new.parent_id;
  depth int := 0;
begin
  while cur is not null loop
    if cur = new.id then raise exception 'A folder cannot be moved inside itself'; end if;
    depth := depth + 1;
    if depth >= 20 then raise exception 'Folders can be nested at most 20 levels deep'; end if;
    select f.parent_id into cur from public.folders f where f.id = cur;
  end loop;
  return new;
end $$;

create trigger folders_check_parent
  before insert or update of parent_id on public.folders
  for each row execute function public.folders_check_parent();

-- ---------- files: folder and pin ----------
alter table public.files
  add column folder_id uuid,
  add column pinned_at timestamptz,
  add foreign key (folder_id, owner_id) references public.folders (id, owner_id) on delete set null (folder_id);
create index files_owner_folder on public.files (owner_id, folder_id) where deleted_at is null;

-- Moving or pinning a diagram is not an edit: only a change to its title or drawing counts as "last modified".
drop trigger files_touch_updated_at on public.files;
create trigger files_touch_updated_at
  before update on public.files
  for each row
  when (old.title is distinct from new.title or old.canvas is distinct from new.canvas or old.deleted_at is distinct from new.deleted_at)
  execute function public.touch_updated_at();

-- Deletes a folder and moves what it held (diagrams and subfolders) up into its parent, so nothing is lost.
-- Runs as the caller, so row level security still decides what it can see and change.
create function public.delete_folder(p_id uuid) returns void
language plpgsql security invoker set search_path = '' as $$
declare
  up uuid;
begin
  select f.parent_id into up from public.folders f where f.id = p_id;
  if not found then raise exception 'Folder not found'; end if;
  update public.files set folder_id = up where folder_id = p_id;
  update public.folders set parent_id = up where parent_id = p_id;
  delete from public.folders where id = p_id;
end $$;
revoke all on function public.delete_folder(uuid) from public, anon;
grant execute on function public.delete_folder(uuid) to authenticated;
