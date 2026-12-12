// Dialogs for the home page's folders: create or edit a folder (name, icon, color), and pick where to move something.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Folder as FolderGlyph, House } from 'lucide-react';
import { FOLDER_COLORS, FOLDER_ICONS, folderOptions, type Folder, type FolderColor } from '../core/folders.ts';
import { FolderIcon, LUCIDE_FOLDER_ICONS } from './FolderIcon.tsx';
import { Icon } from './ui.tsx';

function Modal({ title, onClose, children, className = '' }: { title: string; onClose: () => void; children: ReactNode; className?: string }) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${className}`} role="dialog" aria-modal="true" aria-label={title}>
        <header><h2>{title}</h2><button className="ghost" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
        {children}
      </div>
    </div>
  );
}

export interface FolderDraft { name: string; icon: string; color: FolderColor }

export function FolderDialog({ initial, title, submitLabel, onSubmit, onClose }: {
  initial?: Partial<FolderDraft>; title: string; submitLabel: string; onSubmit: (d: FolderDraft) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(initial?.name ?? '');
  const [icon, setIcon] = useState(initial?.icon ?? 'folder');
  const [color, setColor] = useState<FolderColor>(initial?.color ?? 'slate');
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);

  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try { await onSubmit({ name: name.trim(), icon, color }); onClose(); } catch { setBusy(false); }
  };

  return (
    <Modal title={title} onClose={onClose} className="folder-dialog">
      <form className="folder-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <div className="folder-form-name">
          <FolderIcon icon={icon} color={color} size={22} />
          <input ref={input} value={name} maxLength={80} placeholder="Folder name" aria-label="Folder name" onChange={(e) => setName(e.target.value)} />
        </div>
        <fieldset>
          <legend className="muted small">Color</legend>
          <div className="swatches">
            {FOLDER_COLORS.map((c) => (
              <button type="button" key={c} className="swatch" data-color={c} aria-label={c} aria-pressed={c === color} onClick={() => setColor(c)} />
            ))}
          </div>
        </fieldset>
        <fieldset>
          <legend className="muted small">Icon (optional)</legend>
          <div className="icon-grid">
            {FOLDER_ICONS.map((i) => {
              const Glyph = LUCIDE_FOLDER_ICONS[i] ?? FolderGlyph;
              return (
                <button type="button" key={i} className="icon-pick" data-color={color} aria-label={i.replace(/-/g, ' ')} title={i.replace(/-/g, ' ')} aria-pressed={i === icon} onClick={() => setIcon(i)}>
                  <Glyph size={18} strokeWidth={1.9} />
                </button>
              );
            })}
          </div>
        </fieldset>
        <div className="confirm-foot">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!name.trim() || busy}>{submitLabel}</button>
        </div>
      </form>
    </Modal>
  );
}

/** Lists every folder as a tree, plus the top level. `exclude` hides a folder being moved and its subfolders. */
export function MoveDialog({ title, folders, current, exclude, onMove, onClose }: {
  title: string; folders: Folder[]; current: string | null; exclude?: string; onMove: (folderId: string | null) => Promise<void>; onClose: () => void;
}) {
  const [target, setTarget] = useState<string | null>(current);
  const [busy, setBusy] = useState(false);
  const options = folderOptions(folders, exclude);
  const move = async () => {
    setBusy(true);
    try { await onMove(target); onClose(); } catch { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} className="move-dialog">
      <div className="move-list" role="listbox" aria-label="Destination">
        <button role="option" aria-selected={target === null} className="move-row" onClick={() => setTarget(null)} onDoubleClick={move}>
          <span className="folder-glyph"><House size={16} /></span> All diagrams
        </button>
        {options.map(({ folder, depth }) => (
          <button key={folder.id} role="option" aria-selected={target === folder.id} className="move-row" style={{ paddingLeft: 10 + (depth + 1) * 18 }}
            onClick={() => setTarget(folder.id)} onDoubleClick={move}>
            <FolderIcon icon={folder.icon} color={folder.color} size={15} tile={false} /> <span className="truncate">{folder.name}</span>
          </button>
        ))}
        {!options.length && <p className="muted small move-empty">No folders yet. Create one from the home page.</p>}
      </div>
      <div className="confirm-foot">
        <button onClick={onClose}>Cancel</button>
        <button className="primary" disabled={busy || target === current} onClick={move}>Move here</button>
      </div>
    </Modal>
  );
}

export function RenameDialog({ title, value, onSubmit, onClose }: { title: string; value: string; onSubmit: (v: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(value);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => { input.current?.focus(); input.current?.select(); }, []);
  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    try { await onSubmit(name.trim()); onClose(); } catch { setBusy(false); }
  };
  return (
    <Modal title={title} onClose={onClose} className="folder-dialog">
      <form className="folder-form" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <input ref={input} value={name} maxLength={200} aria-label="Name" onChange={(e) => setName(e.target.value)} />
        <div className="confirm-foot">
          <button type="button" onClick={onClose}>Cancel</button>
          <button type="submit" className="primary" disabled={!name.trim() || busy}>Rename</button>
        </div>
      </form>
    </Modal>
  );
}
