// "Your diagrams" on the home page: folders and diagrams, with breadcrumbs, search, type filters, sorting,
// pinning, grid or list view, and drag and drop to move things between folders.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpDown, ChevronRight, FilePlus, FolderPlus, House, LayoutGrid, List, ListFilter, Pin, Search, X } from 'lucide-react';
import {
  KIND_LABEL, NO_FILTER, SORT_LABEL, diagramKind, filterFiles, filterFolders, folderAndDescendants, folderCounts, folderPath, isFiltering,
  sortFiles, sortFolders, type DiagramKind, type FileFilter, type Folder, type SortKey,
} from '../core/folders.ts';
import type { Theme } from '../core/types.ts';
import { svgDataUrl } from '../lib/export.ts';
import { deleteFile, duplicateFile, moveFile, renameFile, setFilePinned, type FileSummary } from '../lib/files.ts';
import { createFolder, deleteFolder, updateFolder } from '../lib/folders.ts';
import { timeAgo, toast, toastError } from '../lib/ui.ts';
import { confirmDialog } from './ConfirmDialog.tsx';
import { FolderDialog, MoveDialog, RenameDialog } from './FolderDialogs.tsx';
import { FolderIcon } from './FolderIcon.tsx';
import { Menu } from './ui.tsx';

type View = 'grid' | 'list';
const KINDS = Object.keys(KIND_LABEL) as DiagramKind[];
const DRAG_TYPE = 'application/x-devart-item';

/** A setting kept in localStorage between visits. */
function useStored<T extends string>(key: string, fallback: T, allowed: readonly T[]): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    const s = localStorage.getItem(key) as T | null;
    return s && allowed.includes(s) ? s : fallback;
  });
  return [v, (next: T) => { setV(next); localStorage.setItem(key, next); }];
}

function Thumb({ file, theme }: { file: FileSummary; theme: Theme }) {
  const src = useMemo(() => svgDataUrl(file.elements, { theme }), [file.id, file.updatedAt, theme]);
  return <img loading="lazy" alt="" src={src} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />;
}

/** A small popover anchored to its button that closes on an outside click or Escape. */
function Popover({ label, button, active, children }: { label: string; button: React.ReactNode; active?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', esc); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button className={active ? 'fb-tool active' : 'fb-tool'} aria-label={label} aria-expanded={open} onClick={() => setOpen(!open)}>{button}</button>
      {open && <div className="menu-pop fb-pop">{children}</div>}
    </div>
  );
}

type Dialog =
  | { kind: 'new-folder'; parentId: string | null }
  | { kind: 'edit-folder'; folder: Folder }
  | { kind: 'move-folder'; folder: Folder }
  | { kind: 'move-file'; file: FileSummary }
  | { kind: 'rename-file'; file: FileSummary };

export function FileBrowser({ files, folders, folderId, onOpenFolder, onChanged, onNewDiagram, theme }: {
  files: FileSummary[]; folders: Folder[]; folderId: string | null; theme: Theme;
  onOpenFolder: (id: string | null) => void; onChanged: () => void; onNewDiagram: () => void;
}) {
  const [sort, setSort] = useStored<SortKey>('devart-home-sort', 'updated', Object.keys(SORT_LABEL) as SortKey[]);
  const [view, setView] = useStored<View>('devart-home-view', 'grid', ['grid', 'list']);
  const [filter, setFilter] = useState<FileFilter>(NO_FILTER);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const path = folderPath(folders, folderId);
  const here = path.at(-1) ?? null;
  const counts = useMemo(() => folderCounts(folders, files), [folders, files]);
  const filtering = isFiltering(filter);
  const byId = useMemo(() => new Map(folders.map((f) => [f.id, f])), [folders]);

  // Without a filter: what's directly in this folder. With one: everything in this folder and below it.
  const scope = useMemo(() => (folderId ? folderAndDescendants(folders, folderId) : null), [folders, folderId]);
  const inScope = (parent: string | null) => (filtering ? (scope ? parent !== null && scope.has(parent) : true) : parent === folderId);
  const shownFolders = sortFolders(filterFolders(folders.filter((f) => inScope(f.parentId) && f.id !== folderId), filter), sort);
  const shownFiles = sortFiles(filterFiles(files.filter((f) => inScope(f.folderId)), filter), sort);
  const kindsPresent = useMemo(() => new Set(files.map((f) => diagramKind(f.elements))), [files]);

  const run = (p: Promise<unknown>, done?: string) => p.then(() => { if (done) toast(done); onChanged(); }).catch((e) => { toastError(e); throw e; });

  // ---- drag and drop ----
  const dragStart = (e: DragEvent, kind: 'file' | 'folder', id: string) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify({ kind, id }));
    e.dataTransfer.effectAllowed = 'move';
  };
  const dropProps = (target: string | null) => {
    const key = target ?? 'root';
    return {
      onDragOver: (e: DragEvent) => { if (e.dataTransfer.types.includes(DRAG_TYPE)) { e.preventDefault(); setDropTarget(key); } },
      onDragLeave: () => setDropTarget((t) => (t === key ? null : t)),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        setDropTarget(null);
        try {
          const { kind, id } = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as { kind: string; id: string };
          const where = target ? byId.get(target)?.name ?? 'folder' : 'All diagrams';
          if (kind === 'file') {
            const f = files.find((x) => x.id === id);
            if (f && f.folderId !== target) run(moveFile(id, target), `Moved to ${where}`).catch(() => {});
          } else if (kind === 'folder' && id !== target) {
            const f = byId.get(id);
            if (!f || f.parentId === target) return;
            if (target && folderAndDescendants(folders, id).has(target)) { toast("A folder can't go inside itself", true); return; }
            run(updateFolder(id, { parentId: target }), `Moved to ${where}`).catch(() => {});
          }
        } catch { /* not one of ours */ }
      },
      'data-drop': dropTarget === key ? 'over' : undefined,
    };
  };

  // ---- actions ----
  const removeFolder = async (f: Folder) => {
    const n = counts.get(f.id) ?? 0;
    const parent = f.parentId ? byId.get(f.parentId)?.name : 'All diagrams';
    const ok = await confirmDialog({
      title: `Delete the folder "${f.name}"?`,
      message: n || folders.some((x) => x.parentId === f.id)
        ? `Nothing inside is deleted: its diagrams and subfolders move to ${parent}.`
        : 'The folder is empty.',
      confirmLabel: 'Delete folder', danger: true,
    });
    if (!ok) return;
    if (folderId && folderAndDescendants(folders, f.id).has(folderId)) onOpenFolder(f.parentId);
    run(deleteFolder(f.id), 'Folder deleted').catch(() => {});
  };
  const removeFile = async (f: FileSummary) => {
    const ok = await confirmDialog({ title: `Delete "${f.title}"?`, message: 'It will be removed from your diagrams.', confirmLabel: 'Delete', danger: true });
    if (ok) run(deleteFile(f.id), 'Diagram deleted').catch(() => {});
  };

  const folderMenu = (f: Folder) => [
    { label: 'Open', onClick: () => onOpenFolder(f.id) },
    { label: f.pinned ? 'Unpin' : 'Pin to top', onClick: () => run(updateFolder(f.id, { pinned: !f.pinned })).catch(() => {}) },
    { label: 'Rename, icon and color…', onClick: () => setDialog({ kind: 'edit-folder', folder: f }) },
    { label: 'New folder inside…', onClick: () => setDialog({ kind: 'new-folder', parentId: f.id }) },
    { label: 'Move to…', onClick: () => setDialog({ kind: 'move-folder', folder: f }) },
    { label: 'Delete folder', danger: true, onClick: () => removeFolder(f) },
  ];
  const fileMenu = (f: FileSummary) => [
    { label: f.pinned ? 'Unpin' : 'Pin to top', onClick: () => run(setFilePinned(f.id, !f.pinned)).catch(() => {}) },
    { label: 'Rename…', onClick: () => setDialog({ kind: 'rename-file', file: f }) },
    { label: 'Duplicate', onClick: () => run(duplicateFile(f), 'Diagram duplicated').catch(() => {}) },
    { label: 'Move to…', onClick: () => setDialog({ kind: 'move-file', file: f }) },
    { label: 'Delete', danger: true, onClick: () => removeFile(f) },
  ];

  const location = (id: string | null) => (filtering && id !== folderId ? folderPath(folders, id).map((f) => f.name).join(' / ') || 'All diagrams' : null);
  const toggleKind = (k: DiagramKind) => setFilter((f) => ({ ...f, kinds: f.kinds.includes(k) ? f.kinds.filter((x) => x !== k) : [...f.kinds, k] }));
  const activeFilters = filter.kinds.length + (filter.pinnedOnly ? 1 : 0);
  const empty = !shownFolders.length && !shownFiles.length;

  return (
    <section className="recent fb" aria-label="Your diagrams">
      <div className="fb-head">
        <nav className="crumbs" aria-label="Folder path">
          <button className="crumb" {...dropProps(null)} aria-current={!here ? 'page' : undefined} onClick={() => onOpenFolder(null)}>
            <House size={15} /> <span>All diagrams</span>
          </button>
          {path.map((f) => (
            <span key={f.id} className="crumb-step">
              <ChevronRight size={14} className="muted" aria-hidden="true" />
              <button className="crumb" {...dropProps(f.id)} aria-current={f.id === folderId ? 'page' : undefined} onClick={() => onOpenFolder(f.id)}>
                <FolderIcon icon={f.icon} color={f.color} size={15} tile={false} /> <span className="truncate">{f.name}</span>
              </button>
            </span>
          ))}
        </nav>
        <div className="fb-actions">
          {here && <Menu label={`${here.name} options`} items={folderMenu(here).slice(1)} />}
          <button onClick={() => setDialog({ kind: 'new-folder', parentId: folderId })}><FolderPlus size={16} /> New folder</button>
          <button className="primary" onClick={onNewDiagram}><FilePlus size={16} /> New diagram</button>
        </div>
      </div>

      <div className="fb-toolbar">
        <label className="fb-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" placeholder={here ? `Search in ${here.name}` : 'Search folders and diagrams'} value={filter.query}
            onChange={(e) => setFilter({ ...filter, query: e.target.value })} aria-label="Search" />
        </label>
        <Popover label="Filter" active={activeFilters > 0} button={<><ListFilter size={16} /> Filter{activeFilters ? ` (${activeFilters})` : ''}</>}>
          <p className="fb-pop-title muted small">Diagram type</p>
          {KINDS.filter((k) => kindsPresent.has(k) || filter.kinds.includes(k)).map((k) => (
            <label key={k} className="fb-check"><input type="checkbox" checked={filter.kinds.includes(k)} onChange={() => toggleKind(k)} /> {KIND_LABEL[k]}</label>
          ))}
          <div className="menu-sep" />
          <label className="fb-check"><input type="checkbox" checked={filter.pinnedOnly} onChange={(e) => setFilter({ ...filter, pinnedOnly: e.target.checked })} /> Pinned only</label>
          {activeFilters > 0 && <button className="link fb-clear" onClick={() => setFilter({ ...filter, kinds: [], pinnedOnly: false })}>Clear filters</button>}
        </Popover>
        <Popover label="Sort" button={<><ArrowUpDown size={16} /> {SORT_LABEL[sort]}</>}>
          {(Object.keys(SORT_LABEL) as SortKey[]).map((k) => (
            <label key={k} className="fb-check"><input type="radio" name="fb-sort" checked={sort === k} onChange={() => setSort(k)} /> {SORT_LABEL[k]}</label>
          ))}
        </Popover>
        <div className="fb-view" role="group" aria-label="View">
          <button className="ghost" aria-label="Grid view" aria-pressed={view === 'grid'} onClick={() => setView('grid')}><LayoutGrid size={16} /></button>
          <button className="ghost" aria-label="List view" aria-pressed={view === 'list'} onClick={() => setView('list')}><List size={16} /></button>
        </div>
      </div>

      {filtering && (
        <p className="fb-status muted small">
          {shownFolders.length + shownFiles.length} result{shownFolders.length + shownFiles.length === 1 ? '' : 's'} {here ? `in ${here.name} and its subfolders` : 'in all folders'}
          <button className="link" onClick={() => setFilter(NO_FILTER)}><X size={13} /> Clear</button>
        </p>
      )}

      {empty && (
        <div className="fb-empty muted">
          {filtering ? 'Nothing matches.' : here ? 'This folder is empty. Create a diagram here, or drag diagrams onto it.' : 'No diagrams yet. Start with one of the options above.'}
        </div>
      )}

      {!!shownFolders.length && (
        <div className={view === 'grid' ? 'folder-grid' : 'fb-list'}>
          {shownFolders.map((f) => (
            <div key={f.id} className="folder-card" draggable onDragStart={(e) => dragStart(e, 'folder', f.id)} {...dropProps(f.id)}>
              <button className="folder-open" onClick={() => onOpenFolder(f.id)} title={f.name}>
                <FolderIcon icon={f.icon} color={f.color} size={view === 'grid' ? 20 : 16} />
                <span className="folder-text">
                  <b className="truncate">{f.name}</b>
                  <span className="muted small truncate">{location(f.parentId) ?? `${counts.get(f.id) ?? 0} diagram${counts.get(f.id) === 1 ? '' : 's'}`}</span>
                </span>
                {f.pinned && <Pin size={13} className="pin-badge" aria-label="Pinned" />}
              </button>
              <Menu label={`${f.name} options`} items={folderMenu(f)} />
            </div>
          ))}
        </div>
      )}

      {!!shownFiles.length && (
        <div className={view === 'grid' ? 'file-grid' : 'fb-list'}>
          {shownFiles.map((f) => (
            <div key={f.id} className={view === 'grid' ? 'file-card' : 'file-row'} draggable onDragStart={(e) => dragStart(e, 'file', f.id)}>
              <Link to={`/f/${f.id}`} className="file-open" draggable={false}>
                {view === 'grid' && <div className="thumb"><Thumb file={f} theme={theme} /></div>}
                <div className="file-meta">
                  <b className="truncate">{f.title}</b>
                  <span className="muted small truncate">
                    {[location(f.folderId), KIND_LABEL[diagramKind(f.elements)], timeAgo(sort === 'created' ? f.createdAt : f.updatedAt)].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </Link>
              {f.pinned && <Pin size={13} className="pin-badge file-pin" aria-label="Pinned" />}
              <div className="file-menu"><Menu label={`${f.title} options`} items={fileMenu(f)} /></div>
            </div>
          ))}
        </div>
      )}

      {dialog?.kind === 'new-folder' && (
        <FolderDialog title={dialog.parentId ? `New folder in ${byId.get(dialog.parentId)?.name ?? 'folder'}` : 'New folder'} submitLabel="Create folder"
          onClose={() => setDialog(null)} onSubmit={(d) => run(createFolder({ ...d, parentId: dialog.parentId }), 'Folder created')} />
      )}
      {dialog?.kind === 'edit-folder' && (
        <FolderDialog title="Edit folder" submitLabel="Save" initial={dialog.folder}
          onClose={() => setDialog(null)} onSubmit={(d) => run(updateFolder(dialog.folder.id, d))} />
      )}
      {dialog?.kind === 'move-folder' && (
        <MoveDialog title={`Move "${dialog.folder.name}"`} folders={folders} current={dialog.folder.parentId} exclude={dialog.folder.id}
          onClose={() => setDialog(null)} onMove={(to) => run(updateFolder(dialog.folder.id, { parentId: to }), 'Folder moved')} />
      )}
      {dialog?.kind === 'move-file' && (
        <MoveDialog title={`Move "${dialog.file.title}"`} folders={folders} current={dialog.file.folderId}
          onClose={() => setDialog(null)} onMove={(to) => run(moveFile(dialog.file.id, to), 'Diagram moved')} />
      )}
      {dialog?.kind === 'rename-file' && (
        <RenameDialog title="Rename diagram" value={dialog.file.title}
          onClose={() => setDialog(null)} onSubmit={(v) => run(renameFile(dialog.file.id, v))} />
      )}
    </section>
  );
}
