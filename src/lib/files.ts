// Diagram storage: every call goes straight to Supabase, and row level security keeps each user to their own files.
import { diagramSize } from '../core/render.ts';
import type { DiagramTemplate } from '../core/templates.ts';
import type { CanvasElement } from '../core/types.ts';
import { supabase } from './supabase.ts';

export interface FileSummary {
  id: string; title: string; updatedAt: number; createdAt: number; elements: CanvasElement[];
  /** The folder holding it, or null at the top level. */
  folderId: string | null;
  pinned: boolean;
}
export interface DiagramFile { id: string; title: string; elements: CanvasElement[] }

export class DataError extends Error {}
const fail = (error: { message: string } | null): never => { throw new DataError(error?.message ?? 'Something went wrong'); };

/** A drawing abandoned before anything was added isn't worth listing. */
const isBlank = (title: string, elements: CanvasElement[]) => elements.length === 0 && title === 'Untitled architecture';

/** The signed-in user's own diagrams. Diagrams shared with them are readable too, so the owner filter matters. */
export async function listFiles(): Promise<FileSummary[]> {
  const uid = (await supabase.auth.getSession()).data.session?.user.id;
  if (!uid) return [];
  const { data, error } = await supabase.from('files').select('id, title, canvas, updated_at, created_at, folder_id, pinned_at')
    .eq('owner_id', uid).is('deleted_at', null).order('updated_at', { ascending: false }).limit(500);
  if (error) fail(error);
  return (data ?? [])
    .map((r) => ({
      id: r.id as string, title: r.title as string, elements: r.canvas as CanvasElement[],
      updatedAt: Date.parse(r.updated_at as string), createdAt: Date.parse(r.created_at as string),
      folderId: (r.folder_id as string | null) ?? null, pinned: r.pinned_at != null,
    }))
    .filter((f) => !isBlank(f.title, f.elements));
}

export async function getFile(id: string): Promise<DiagramFile | null> {
  const { data, error } = await supabase.from('files').select('id, title, canvas').eq('id', id).is('deleted_at', null).maybeSingle();
  if (error) fail(error);
  return data ? { id: data.id as string, title: data.title as string, elements: data.canvas as CanvasElement[] } : null;
}

export async function createFile(title: string, elements: CanvasElement[] = [], folderId: string | null = null): Promise<string> {
  const { data, error } = await supabase.from('files')
    .insert({ title: title.trim().slice(0, 200) || 'Untitled', canvas: elements, folder_id: folderId }).select('id').single();
  if (error) fail(error);
  return data!.id as string;
}

export async function createFromTemplate(t: DiagramTemplate, folderId: string | null = null): Promise<string> {
  const size = diagramSize({ diagramType: t.type, code: t.code });
  const el: CanvasElement = { id: crypto.randomUUID().slice(0, 12), x: 0, y: 0, z: 1, ...size, type: 'diagram', diagramType: t.type, code: t.code, title: t.name };
  return createFile(t.name, [el], folderId);
}

export async function renameFile(id: string, title: string) {
  const { error } = await supabase.from('files').update({ title: title.trim().slice(0, 200) || 'Untitled' }).eq('id', id);
  if (error) fail(error);
}

export async function saveElements(id: string, elements: CanvasElement[]) {
  const { data, error } = await supabase.from('files').update({ canvas: elements }).eq('id', id).select('id');
  if (error) fail(error);
  // Row level security turns a write without permission into "nothing updated" rather than an error.
  if (!data?.length) throw new DataError("You can't edit this diagram any more. Ask the owner for edit access.");
}

/** Marks the file deleted rather than removing the row, so it can be brought back. */
export async function deleteFile(id: string) {
  const { error } = await supabase.from('files').update({ deleted_at: new Date().toISOString() }).eq('id', id);
  if (error) fail(error);
}

/** Puts the diagram in a folder, or at the top level with null. Doesn't change its "last modified" time. */
export async function moveFile(id: string, folderId: string | null) {
  const { error } = await supabase.from('files').update({ folder_id: folderId }).eq('id', id);
  if (error) fail(error);
}

export async function setFilePinned(id: string, pinned: boolean) {
  const { error } = await supabase.from('files').update({ pinned_at: pinned ? new Date().toISOString() : null }).eq('id', id);
  if (error) fail(error);
}

/** Makes a copy of a diagram in the same folder and returns the copy's id. */
export async function duplicateFile(f: FileSummary): Promise<string> {
  return createFile(`${f.title} copy`.slice(0, 200), f.elements, f.folderId);
}
