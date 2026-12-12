import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import * as Y from 'yjs';
import { Eye, Lock, Maximize2, Minimize2, Share2 } from 'lucide-react';
import { toast, toastError, toggleTheme, useLoad, useTheme } from '../lib/ui.ts';
import { renameFile, saveElements, type DiagramFile } from '../lib/files.ts';
import { openFile, requestAccess, type LinkAccess, type OpenedFile, type Role, type ShareRole } from '../lib/sharing.ts';
import { onNotification } from '../lib/notifications.ts';
import { signInWithGoogle, useSession } from '../lib/auth.ts';
import { ShareDialog } from '../components/ShareDialog.tsx';
import { NotificationBell } from '../components/NotificationBell.tsx';
import { UserMenu } from '../components/UserMenu.tsx';
import { Logo } from '../components/ui.tsx';
import { Canvas, removeElements } from '../components/Canvas.tsx';
import { DiagramPanel } from '../components/DiagramPanel.tsx';
import { Icon } from '../components/ui.tsx';
import { ExportMenu } from '../components/ExportMenu.tsx';
import type { CanvasElement, DiagramSelection } from '../core/types.ts';

type SaveState = 'saved' | 'saving' | 'error';
const SAVE_DELAY_MS = 800, RETRY_MS = 5000;

/**
 * The canvas edits a Yjs document in memory (for undo and fine-grained updates).
 * It is loaded from the saved elements, and each change is written back to Supabase after a short pause.
 */
export function useFileDoc(file: DiagramFile, canEdit: boolean) {
  const [save, setSave] = useState<SaveState>('saved');
  const doc = useMemo(() => {
    const d = new Y.Doc();
    // The 'load' origin keeps the initial content out of the undo history.
    d.transact(() => { const m = d.getMap<CanvasElement>('elements'); for (const e of file.elements) m.set(e.id, e); }, 'load');
    return d;
  }, [file.id]);

  useEffect(() => {
    const els = doc.getMap<CanvasElement>('elements');
    let timer: ReturnType<typeof setTimeout> | undefined;
    let dirty = false;
    let chain: Promise<void> = Promise.resolve();

    const flush = () => {
      clearTimeout(timer);
      timer = undefined;
      if (!dirty) return chain;
      dirty = false;
      const snapshot = [...els.values()];
      chain = chain.then(() => saveElements(file.id, snapshot)).then(() => { if (!dirty && !timer) setSave('saved'); }).catch((e) => {
        dirty = true;
        setSave('error');
        toastError(e);
        timer = setTimeout(flush, RETRY_MS);
      });
      return chain;
    };
    // View only: nothing is written back. The canvas doesn't offer edits, and the database would refuse them anyway.
    if (!canEdit) return;
    const onUpdate = () => { dirty = true; setSave('saving'); clearTimeout(timer); timer = setTimeout(flush, SAVE_DELAY_MS); };
    const onHide = () => { if (document.visibilityState === 'hidden') void flush(); };
    const onLeave = (e: BeforeUnloadEvent) => { if (dirty || timer) { void flush(); e.preventDefault(); } };

    doc.on('update', onUpdate);
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('beforeunload', onLeave);
    return () => {
      doc.off('update', onUpdate);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('beforeunload', onLeave);
      void flush();
    };
  }, [doc, file.id, canEdit]);

  return { doc, save };
}

export function EditorPage() {
  const { id } = useParams();
  return <EditorLoader key={id} fileId={id!} />;
}

function EditorLoader({ fileId }: { fileId: string }) {
  const { data: file, error, reload } = useLoad(`file:${fileId}`, () => openFile(fileId));
  // When the owner answers or shares, the page picks up the new access without a refresh.
  useEffect(() => onNotification((n) => { if (n.fileId === fileId && (n.kind === 'access_granted' || n.kind === 'shared')) reload(); }), [fileId]);
  if (error) return <div className="center"><div><h2>Couldn't open this diagram</h2><p className="muted">{error}</p><Link to="/">Back to home</Link></div></div>;
  if (file === undefined) return <div className="center muted">Loading…</div>;
  if (file === null) return <div className="center"><div><h2>Diagram not found</h2><p className="muted">It may have been deleted.</p><Link to="/">Back to home</Link></div></div>;
  if (file.role === null) return <NoAccess file={file} onRequested={reload} />;
  return <Editor key={file.role} file={{ id: file.id, title: file.title, elements: file.elements }} role={file.role} linkAccess={file.linkAccess} ownerName={file.ownerName} pending={file.pending} />;
}

/** Shown to someone without access: sign in, or ask the owner for access. */
function NoAccess({ file, onRequested }: { file: Extract<OpenedFile, { role: null }>; onRequested: () => void }) {
  const session = useSession();
  const [role, setRole] = useState<ShareRole>('editor');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try { await requestAccess(file.id, role, message); toast("Request sent. You'll be notified here when the owner answers."); onRequested(); }
    catch (e) { toastError(e); setBusy(false); }
  };
  return (
    <div className="no-access">
      <header className="home-bar">{session && <><NotificationBell /><UserMenu /></>}</header>
      <div className="center">
        <div className="no-access-card">
          <span className="no-access-icon"><Lock size={22} /></span>
          <h2>You need access</h2>
          {!session ? (
            <>
              <p className="muted">Sign in to ask the owner for access to this diagram.</p>
              <button className="primary" onClick={() => signInWithGoogle()}>Sign in with Google</button>
            </>
          ) : file.pending ? (
            <p className="muted">Your request has been sent. You'll get a notification here as soon as the owner answers, and this page opens the diagram by itself.</p>
          ) : (
            <form onSubmit={(e) => { e.preventDefault(); send(); }}>
              <p className="muted">Ask the owner for access. They'll get a notification in DevArt.</p>
              <div className="role-pick" role="radiogroup" aria-label="Access to ask for">
                <label><input type="radio" name="ask" checked={role === 'viewer'} onChange={() => setRole('viewer')} /> View</label>
                <label><input type="radio" name="ask" checked={role === 'editor'} onChange={() => setRole('editor')} /> Edit</label>
              </div>
              <textarea rows={3} maxLength={500} placeholder="Message (optional)" aria-label="Message to the owner" value={message} onChange={(e) => setMessage(e.target.value)} />
              <button type="submit" className="primary" disabled={busy}>{busy ? 'Sending…' : 'Request access'}</button>
            </form>
          )}
          <Link to="/" className="small">{session ? 'Back to home' : <Logo />}</Link>
        </div>
      </div>
    </div>
  );
}

const SAVE_TEXT: Record<SaveState, string> = {
  saved: 'All changes saved',
  saving: 'Saving…',
  error: "Couldn't save. Retrying…",
};

function Editor({ file, role, linkAccess: initialLink, ownerName, pending }: {
  file: DiagramFile; role: Role; linkAccess: LinkAccess; ownerName: string | null; pending: boolean;
}) {
  const theme = useTheme();
  const session = useSession();
  const canEdit = role !== 'viewer';
  const { doc, save } = useFileDoc(file, canEdit);
  const [shareOpen, setShareOpen] = useState(false);
  const [linkAccess, setLinkAccess] = useState(initialLink);
  const [asked, setAsked] = useState(pending);
  const askToEdit = () => requestAccess(file.id, 'editor').then(() => { setAsked(true); toast("Request sent. You'll be notified here when the owner answers."); }).catch(toastError);
  const [selected, setSelected] = useState<string | null>(null);
  const [part, setPart] = useState<DiagramSelection | null>(null);
  const [title, setTitle] = useState(file.title);
  const [savedTitle, setSavedTitle] = useState(file.title);
  const [elements, setElements] = useState<CanvasElement[]>([]);
  useEffect(() => { document.title = `${savedTitle} · DevArt`; return () => { document.title = 'DevArt'; }; }, [savedTitle]);

  useEffect(() => {
    const yEls = doc.getMap<CanvasElement>('elements');
    const on = () => setElements([...yEls.values()]);
    on();
    yEls.observe(on);
    return () => yEls.unobserve(on);
  }, [doc]);

  // Hide UI (Mod+\): the palette, properties panel and zoom bar step aside. Mod+\ again or Esc brings them back.
  const [uiHidden, setUiHidden] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.code === 'Backslash') { e.preventDefault(); setUiHidden((h) => !h); return; }
      if (e.key === 'Escape' && uiHidden && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, .cm-editor')) setUiHidden(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [uiHidden]);

  const saveTitle = () => {
    const next = title.trim();
    if (!canEdit) return;
    if (!next || next === savedTitle) return;
    renameFile(file.id, next).then(() => setSavedTitle(next)).catch(toastError);
  };

  // The panel follows the selection, and otherwise shows the file's first diagram.
  const selectedEl = selected ? elements.find((e) => e.id === selected) : undefined;
  const diagram = selectedEl?.type === 'diagram' ? selectedEl : selectedEl ? undefined : elements.find((e) => e.type === 'diagram');

  return (
    <div className="editor">
      <header className="topbar">
        <Link to="/" className="ghost-link" aria-label="Back to home"><Icon name="back" /></Link>
        <input className="title-input" aria-label="Diagram name" value={title} readOnly={!canEdit} onChange={(e) => setTitle(e.target.value)} onBlur={saveTitle} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {canEdit
          ? <span className={`save-state ${save === 'saved' ? 'muted' : 'warn'}`} role="status">{SAVE_TEXT[save]}</span>
          : <span className="view-chip" title={ownerName ? `Owned by ${ownerName}` : undefined}><Eye size={14} /> View only</span>}
        {role !== 'owner' && ownerName && <span className="muted small truncate owner-note">by {ownerName}</span>}
        <div className="grow" />
        {!canEdit && session && (asked
          ? <span className="muted small">Edit access requested</span>
          : <button onClick={askToEdit}>Request edit access</button>)}
        {!canEdit && !session && <button onClick={() => signInWithGoogle()}>{linkAccess === 'edit' ? 'Sign in to edit' : 'Sign in'}</button>}
        <button className="ghost" aria-label="Switch theme" onClick={toggleTheme}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
        <FullscreenButton target={() => document.querySelector('.editor')} />
        <ExportMenu elements={elements} title={title} theme={theme} />
        {session && <button className={role === 'owner' ? 'primary share-btn' : 'share-btn'} onClick={() => setShareOpen(true)}><Share2 size={15} /> Share</button>}
        {session && <NotificationBell />}
        {session && <UserMenu />}
      </header>
      <div className="editor-body">
        <Canvas
          doc={doc} theme={theme} synced selected={selected} onSelect={setSelected}
          diagramSelection={part} onDiagramSelection={setPart}
          uiHidden={uiHidden} onToggleUi={() => setUiHidden((h) => !h)} readOnly={!canEdit}
        />
        {canEdit && !uiHidden && diagram && <DiagramPanel doc={doc} element={diagram} canDelete={elements.length > 1} selection={part} onSelection={setPart} />}
        {canEdit && !uiHidden && selectedEl && selectedEl.type !== 'diagram' && (
          <aside className="dpanel" aria-label="Properties">
            <div className="visual">
              <p className="muted small">This shape was made with an earlier version of DevArt. You can move, resize, and retype it on the canvas.</p>
              <button className="danger" onClick={() => { removeElements(doc, [selectedEl.id]); setSelected(null); }}><Icon name="trash" size={14} /> Delete</button>
            </div>
          </aside>
        )}
      </div>
      {shareOpen && session && (
        <ShareDialog fileId={file.id} title={savedTitle} myId={session.user.id} onClose={() => setShareOpen(false)} onLinkChange={setLinkAccess} />
      )}
    </div>
  );
}

/** Whether the page is in full screen, kept in step with the browser (Esc leaves it too). */
export function useFullscreen() {
  const [on, setOn] = useState(() => !!document.fullscreenElement);
  useEffect(() => {
    const sync = () => setOn(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', sync);
    return () => document.removeEventListener('fullscreenchange', sync);
  }, []);
  return on;
}

export function FullscreenButton({ target }: { target: () => Element | null }) {
  const on = useFullscreen();
  if (!document.fullscreenEnabled) return null;
  const toggle = () => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void target()?.requestFullscreen().catch(() => toast("This browser didn't allow full screen", true));
  };
  return (
    <button className="ghost" aria-label={on ? 'Exit full screen' : 'Full screen'} title={on ? 'Exit full screen (Esc)' : 'Full screen'} onClick={toggle}>
      {on ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
    </button>
  );
}
