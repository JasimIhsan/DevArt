// "Share": add people by email as viewers or editors, answer access requests, change or remove people's access,
// and set who the link works for. Laid out like a shared document's share dialog.
import { useEffect, useRef, useState } from 'react';
import { Check, Globe, Link2, Lock, UserPlus } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { onNotification } from '../lib/notifications.ts';
import {
  LINK_LABEL, ROLE_LABEL, getSharing, removeMember, respondToRequest, setLinkAccess, setMemberRole, shareUrl, shareWith,
  type LinkAccess, type ShareRole, type Sharing,
} from '../lib/sharing.ts';
import { timeAgo, toast, toastError, useLoad } from '../lib/ui.ts';
import { confirmDialog } from './ConfirmDialog.tsx';
import { Icon } from './ui.tsx';

export function Avatar({ name, url, size = 32 }: { name: string; url: string | null; size?: number }) {
  return url
    ? <img className="avatar" style={{ width: size, height: size }} src={url} alt="" referrerPolicy="no-referrer" />
    : <span className="avatar avatar-fallback" style={{ width: size, height: size }} aria-hidden="true">{(name || '?').slice(0, 1).toUpperCase()}</span>;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ShareDialog({ fileId, title, myId, onClose, onLinkChange }: {
  fileId: string; title: string; myId: string; onClose: () => void; onLinkChange?: (l: LinkAccess) => void;
}) {
  const nav = useNavigate();
  const { data, error, reload } = useLoad<Sharing>(`sharing:${fileId}`, () => getSharing(fileId));
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ShareRole>('editor');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.modal.confirm')) onClose(); };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);
  // A request that arrives while the dialog is open shows up straight away.
  useEffect(() => onNotification((n) => { if (n.fileId === fileId) reload(); }), [fileId]);

  const act = async (p: Promise<unknown>, done?: string) => {
    setBusy(true);
    try { await p; if (done) toast(done); reload(); } catch (e) { toastError(e); } finally { setBusy(false); }
  };
  const share = () => {
    if (!EMAIL.test(email.trim())) { toast('Enter an email address', true); return; }
    act(shareWith(fileId, email, role).then(() => setEmail('')), `Shared with ${email.trim()}`);
  };
  const changeLink = (l: LinkAccess) => act(setLinkAccess(fileId, l).then(() => onLinkChange?.(l)), l === 'restricted' ? 'Only people with access can open it' : 'Link updated');
  const copy = () => navigator.clipboard.writeText(shareUrl(fileId)).then(
    () => { setCopied(true); setTimeout(() => setCopied(false), 1800); },
    () => toast('Copy failed. Select the address and copy it.', true),
  );
  const leave = async () => {
    if (!(await confirmDialog({ title: `Leave "${title}"?`, message: "You won't be able to open it again unless someone shares it with you.", confirmLabel: 'Leave', danger: true }))) return;
    removeMember(fileId, myId).then(() => { toast('You no longer have access'); nav('/'); }).catch(toastError);
  };

  const owner = !!data?.isOwner;
  const link = data?.linkAccess ?? 'restricted';

  return (
    <div className="modal-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="modal share-dialog" role="dialog" aria-modal="true" aria-label={`Share ${title}`}>
        <header><h2 className="truncate">Share “{title}”</h2><button className="ghost" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>

        {error && <p className="warn small share-pad" role="alert">{error}</p>}
        {!data && !error && <p className="muted share-pad">Loading…</p>}

        {data && (
          <div className="share-body">
            {owner && (
              <form className="share-add" onSubmit={(e) => { e.preventDefault(); share(); }}>
                <label className="share-email">
                  <UserPlus size={16} aria-hidden="true" />
                  <input ref={input} type="email" placeholder="Add people by email" aria-label="Email address" value={email} onChange={(e) => setEmail(e.target.value)} />
                </label>
                <select aria-label="Access to give" value={role} onChange={(e) => setRole(e.target.value as ShareRole)}>
                  <option value="viewer">Viewer</option><option value="editor">Editor</option>
                </select>
                <button type="submit" className="primary" disabled={busy || !email.trim()}>Share</button>
              </form>
            )}

            {owner && data.requests.length > 0 && (
              <section aria-label="Access requests">
                <h3>Asking for access</h3>
                {data.requests.map((r) => <RequestRow key={r.id} r={r} busy={busy} onAnswer={(ok, as) => act(respondToRequest(r.id, ok, as), ok ? `${r.name} can now ${as === 'editor' ? 'edit' : 'view'}` : 'Request declined')} />)}
              </section>
            )}

            <section aria-label="People with access">
              <h3>People with access</h3>
              <ul className="share-people">
                {data.members.map((m) => (
                  <li key={m.userId}>
                    <Avatar name={m.name} url={m.avatarUrl} />
                    <span className="share-who">
                      <b className="truncate">{m.name}{m.userId === myId ? ' (you)' : ''}</b>
                      <span className="muted small truncate">{m.email}{m.viaLink ? ' · joined with the link' : ''}</span>
                    </span>
                    {m.role === 'owner' || !owner ? (
                      m.userId === myId && m.role !== 'owner'
                        ? <button className="link small" onClick={leave}>{ROLE_LABEL[m.role]} · Leave</button>
                        : <span className="muted small">{ROLE_LABEL[m.role]}</span>
                    ) : (
                      <select aria-label={`Access for ${m.name}`} value={m.role} disabled={busy} onChange={(e) => {
                        const v = e.target.value;
                        if (v === 'remove') act(removeMember(fileId, m.userId), `Removed ${m.name}`);
                        else act(setMemberRole(fileId, m.userId, v as ShareRole));
                      }}>
                        <option value="viewer">Viewer</option><option value="editor">Editor</option><option value="remove">Remove access</option>
                      </select>
                    )}
                  </li>
                ))}
              </ul>
            </section>

            <section aria-label="General access">
              <h3>General access</h3>
              <div className="share-link-row">
                <span className={`share-link-icon ${link === 'restricted' ? '' : 'open'}`}>{link === 'restricted' ? <Lock size={16} /> : <Globe size={16} />}</span>
                <span className="share-who">
                  {owner ? (
                    <select className="bare-select" aria-label="Who can open the link" value={link === 'restricted' ? 'restricted' : 'anyone'} disabled={busy}
                      onChange={(e) => changeLink(e.target.value === 'restricted' ? 'restricted' : 'view')}>
                      <option value="restricted">Restricted</option><option value="anyone">Anyone with the link</option>
                    </select>
                  ) : <b>{link === 'restricted' ? 'Restricted' : 'Anyone with the link'}</b>}
                  <span className="muted small">
                    {link === 'restricted' ? 'Only people with access can open it with the link.' : `Anyone on the internet with the link can ${link === 'edit' ? 'edit (after signing in)' : 'view'}.`}
                  </span>
                </span>
                {link !== 'restricted' && (owner ? (
                  <select aria-label="What the link allows" value={link} disabled={busy} onChange={(e) => changeLink(e.target.value as LinkAccess)}>
                    <option value="view">Viewer</option><option value="edit">Editor</option>
                  </select>
                ) : <span className="muted small">{LINK_LABEL[link].endsWith('edit') ? 'Editor' : 'Viewer'}</span>)}
              </div>
            </section>
          </div>
        )}

        <div className="share-foot">
          <button onClick={copy}>{copied ? <><Check size={16} /> Copied</> : <><Link2 size={16} /> Copy link</>}</button>
          <button className="primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}

function RequestRow({ r, busy, onAnswer }: { r: Sharing['requests'][number]; busy: boolean; onAnswer: (approve: boolean, role: ShareRole) => void }) {
  const [as, setAs] = useState<ShareRole>(r.role);
  return (
    <div className="share-request">
      <Avatar name={r.name} url={r.avatarUrl} />
      <span className="share-who">
        <b className="truncate">{r.name}</b>
        <span className="muted small truncate">{r.email} · asks to {r.role === 'editor' ? 'edit' : 'view'} · {timeAgo(r.createdAt)}</span>
        {r.message && <span className="share-msg">“{r.message}”</span>}
      </span>
      <span className="share-request-actions">
        <select aria-label="Access to give" value={as} onChange={(e) => setAs(e.target.value as ShareRole)}>
          <option value="viewer">Viewer</option><option value="editor">Editor</option>
        </select>
        <button disabled={busy} onClick={() => onAnswer(false, as)}>Decline</button>
        <button className="primary" disabled={busy} onClick={() => onAnswer(true, as)}>Approve</button>
      </span>
    </div>
  );
}
