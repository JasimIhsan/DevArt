// Folder tree logic for the home page: paths, descendants, sorting and filtering. No storage, no React.
import type { CanvasElement, DiagramType } from './types.ts';

export const FOLDER_COLORS = ['slate', 'red', 'orange', 'amber', 'green', 'teal', 'blue', 'indigo', 'violet', 'pink'] as const;
export type FolderColor = (typeof FOLDER_COLORS)[number];

/** Lucide icon names a folder can use. The database accepts any kebab-case name; the app offers these. */
export const FOLDER_ICONS = [
  'folder', 'briefcase', 'workflow', 'network', 'layers', 'box', 'database', 'server', 'cloud', 'code', 'git-branch', 'cpu',
  'globe', 'smartphone', 'bot', 'shield', 'users', 'building-2', 'rocket', 'lightbulb', 'flask-conical', 'book-open',
  'graduation-cap', 'file-text', 'archive', 'palette', 'star', 'heart', 'flag', 'target', 'bookmark', 'sparkles',
] as const;

export interface Folder {
  id: string;
  parentId: string | null;
  name: string;
  icon: string;
  color: FolderColor;
  pinned: boolean;
  createdAt: number;
  updatedAt: number;
}

/** The fields of a diagram that sorting and filtering look at. */
export interface ItemLike { id: string; title: string; updatedAt: number; createdAt: number; pinned: boolean; folderId: string | null; elements: CanvasElement[] }

export type SortKey = 'updated' | 'created' | 'name' | 'name-desc';
export const SORT_LABEL: Record<SortKey, string> = { updated: 'Last modified', created: 'Date created', name: 'Name A to Z', 'name-desc': 'Name Z to A' };

/** What a diagram is, for the type filter. A file with a single kind of diagram is that kind; anything else is a drawing. */
export type DiagramKind = DiagramType | 'drawing';
export const KIND_LABEL: Record<DiagramKind, string> = {
  drawing: 'Drawing', architecture: 'Architecture', flowchart: 'Flow chart', erd: 'Database', docdb: 'Documents', sequence: 'Sequence', bpmn: 'BPMN',
};

export function diagramKind(elements: CanvasElement[]): DiagramKind {
  const types = new Set(elements.filter((e) => e.type === 'diagram' && e.diagramType).map((e) => e.diagramType!));
  return types.size === 1 ? [...types][0] : 'drawing';
}

/** From the top level down to the folder itself. Stops on a missing parent or a loop. */
export function folderPath(folders: Folder[], id: string | null): Folder[] {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const path: Folder[] = [];
  const seen = new Set<string>();
  let cur = id ? byId.get(id) : undefined;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    path.unshift(cur);
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return path;
}

/** Ids of the folder and every folder inside it, at any depth. */
export function folderAndDescendants(folders: Folder[], id: string): Set<string> {
  const out = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of folders) if (f.parentId && out.has(f.parentId) && !out.has(f.id)) { out.add(f.id); grew = true; }
  }
  return out;
}

/** How many diagrams each folder holds, counting its subfolders too. */
export function folderCounts(folders: Folder[], files: { folderId: string | null }[]): Map<string, number> {
  const parent = new Map(folders.map((f) => [f.id, f.parentId]));
  const counts = new Map<string, number>();
  for (const file of files) {
    const seen = new Set<string>();
    for (let id = file.folderId; id && parent.has(id) && !seen.has(id); id = parent.get(id) ?? null) {
      seen.add(id);
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
  return counts;
}

/** Folders listed for picking a move target, indented by depth. `exclude` hides a folder and everything inside it. */
export function folderOptions(folders: Folder[], exclude?: string): { folder: Folder; depth: number }[] {
  const hidden = exclude ? folderAndDescendants(folders, exclude) : new Set<string>();
  const out: { folder: Folder; depth: number }[] = [];
  const walk = (parent: string | null, depth: number) => {
    for (const f of sortFolders(folders.filter((x) => x.parentId === parent && !hidden.has(x.id)), 'name')) {
      out.push({ folder: f, depth });
      walk(f.id, depth + 1);
    }
  };
  walk(null, 0);
  return out;
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });

/** Pinned first, then by the chosen order. */
export function sortFolders(list: Folder[], sort: SortKey): Folder[] {
  return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || compare(a.name, b.name, a, b, sort));
}

export function sortFiles<T extends ItemLike>(list: T[], sort: SortKey): T[] {
  return [...list].sort((a, b) => Number(b.pinned) - Number(a.pinned) || compare(a.title, b.title, a, b, sort));
}

function compare(an: string, bn: string, a: { updatedAt: number; createdAt: number }, b: { updatedAt: number; createdAt: number }, sort: SortKey) {
  switch (sort) {
    case 'name': return byName(an, bn);
    case 'name-desc': return byName(bn, an);
    case 'created': return b.createdAt - a.createdAt || byName(an, bn);
    default: return b.updatedAt - a.updatedAt || byName(an, bn);
  }
}

export interface FileFilter { query: string; kinds: DiagramKind[]; pinnedOnly: boolean }
export const NO_FILTER: FileFilter = { query: '', kinds: [], pinnedOnly: false };
export const isFiltering = (f: FileFilter) => !!f.query.trim() || f.kinds.length > 0 || f.pinnedOnly;

const matches = (text: string, query: string) => text.toLowerCase().includes(query.trim().toLowerCase());

export function filterFiles<T extends ItemLike>(list: T[], f: FileFilter): T[] {
  return list.filter((x) => (!f.query.trim() || matches(x.title, f.query))
    && (!f.kinds.length || f.kinds.includes(diagramKind(x.elements)))
    && (!f.pinnedOnly || x.pinned));
}

export function filterFolders(list: Folder[], f: FileFilter): Folder[] {
  // A type filter is about diagrams, so it hides folders; a search or "pinned" filter applies to folders too.
  if (f.kinds.length) return [];
  return list.filter((x) => (!f.query.trim() || matches(x.name, f.query)) && (!f.pinnedOnly || x.pinned));
}
