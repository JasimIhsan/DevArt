// Folder storage: straight to Supabase, with row level security keeping each user to their own folders.
import type { Folder, FolderColor } from '../core/folders.ts';
import { DataError } from './files.ts';
import { supabase } from './supabase.ts';

const fail = (error: { message: string } | null): never => { throw new DataError(error?.message ?? 'Something went wrong'); };

const cleanName = (name: string) => name.trim().slice(0, 80) || 'New folder';

export async function listFolders(): Promise<Folder[]> {
  const { data, error } = await supabase.from('folders').select('id, parent_id, name, icon, color, pinned_at, created_at, updated_at').limit(1000);
  if (error) fail(error);
  return (data ?? []).map((r) => ({
    id: r.id as string, parentId: (r.parent_id as string | null) ?? null, name: r.name as string,
    icon: r.icon as string, color: r.color as FolderColor, pinned: r.pinned_at != null,
    createdAt: Date.parse(r.created_at as string), updatedAt: Date.parse(r.updated_at as string),
  }));
}

export async function createFolder(f: { name: string; parentId: string | null; icon?: string; color?: FolderColor }): Promise<string> {
  const { data, error } = await supabase.from('folders')
    .insert({ name: cleanName(f.name), parent_id: f.parentId, icon: f.icon ?? 'folder', color: f.color ?? 'slate' }).select('id').single();
  if (error) fail(error);
  return data!.id as string;
}

export async function updateFolder(id: string, patch: { name?: string; icon?: string; color?: FolderColor; parentId?: string | null; pinned?: boolean }) {
  const row: Record<string, unknown> = {};
  if (patch.name !== undefined) row.name = cleanName(patch.name);
  if (patch.icon !== undefined) row.icon = patch.icon;
  if (patch.color !== undefined) row.color = patch.color;
  if (patch.parentId !== undefined) row.parent_id = patch.parentId;
  if (patch.pinned !== undefined) row.pinned_at = patch.pinned ? new Date().toISOString() : null;
  const { error } = await supabase.from('folders').update(row).eq('id', id);
  if (error) fail(error);
}

/** Deletes the folder. Its diagrams and subfolders move up into its parent. */
export async function deleteFolder(id: string) {
  const { error } = await supabase.rpc('delete_folder', { p_id: id });
  if (error) fail(error);
}
