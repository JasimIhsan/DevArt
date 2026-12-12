// The bell in the top bar. It fills live through Supabase Realtime; access requests can be approved or declined from it.
import { useEffect, useRef, useState } from 'react';
import { Bell, Check, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { clearNotification, markRead, onNotification, useNotifications, type AppNotification } from '../lib/notifications.ts';
import { respondToRequest, type ShareRole } from '../lib/sharing.ts';
import { supabase } from '../lib/supabase.ts';
import { timeAgo, toast, toastError } from '../lib/ui.ts';
import { Avatar } from './ShareDialog.tsx';

type Status = 'pending' | 'approved' | 'declined';

function text(n: AppNotification) {
  const who = n.actorName ?? n.actorEmail ?? 'Someone';
  const what = n.fileTitle ? `“${n.fileTitle}”` : 'a diagram';
  switch (n.kind) {
    case 'access_request': return <><b>{who}</b> asks to {n.role === 'editor' ? 'edit' : 'view'} {what}</>;
    case 'access_granted': return <><b>{who}</b> gave you {n.role === 'editor' ? 'edit' : 'view'} access to {what}</>;
    case 'access_declined': return <><b>{who}</b> declined your request for {what}</>;
    case 'shared': return <><b>{who}</b> shared {what} with you {n.role === 'editor' ? 'to edit' : 'to view'}</>;
  }
}

export function NotificationBell() {
  const nav = useNavigate();
  const { items } = useNotifications();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<Record<string, Status>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const unread = items.filter((n) => !n.read).length;

  useEffect(() => {
    if (!open) return;
    const close = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', esc);
    return () => { window.removeEventListener('pointerdown', close); window.removeEventListener('keydown', esc); };
  }, [open]);

  // A short toast for each notification that arrives while the app is open.
  useEffect(() => onNotification((n) => {
    const who = n.actorName ?? n.actorEmail ?? 'Someone';
    toast(n.kind === 'access_request' ? `${who} is asking for access`
      : n.kind === 'access_declined' ? `${who} declined your request`
      : n.kind === 'access_granted' ? `${who} gave you access` : `${who} shared a diagram with you`);
  }), []);

  // Whether each request is still open, so answered ones (here, in the share dialog, or in another tab) lose their buttons.
  const requestIds = items.filter((n) => n.kind === 'access_request' && n.requestId).map((n) => n.requestId!).join(',');
  useEffect(() => {
    if (!open || !requestIds) return;
    supabase.from('access_requests').select('id, status').in('id', requestIds.split(',')).then(({ data }) => {
      if (data) setStatus((s) => ({ ...s, ...Object.fromEntries(data.map((r) => [r.id as string, r.status as Status])) }));
    });
  }, [open, requestIds]);

  const toggle = () => {
    setOpen(!open);
    // Opening marks what's there as seen; requests still waiting for an answer stay unread.
    if (!open) markRead(items.filter((n) => !n.read && n.kind !== 'access_request').map((n) => n.id)).catch(() => {});
  };
  const answer = async (n: AppNotification, approve: boolean, role: ShareRole) => {
    setBusy(n.id);
    try {
      await respondToRequest(n.requestId!, approve, role);
      setStatus((s) => ({ ...s, [n.requestId!]: approve ? 'approved' : 'declined' }));
      toast(approve ? `${n.actorName ?? 'They'} can now ${role === 'editor' ? 'edit' : 'view'}` : 'Request declined');
    } catch (e) { toastError(e); } finally { setBusy(null); }
  };
  const go = (n: AppNotification) => {
    if (!n.fileId || n.kind === 'access_declined') return;
    setOpen(false);
    if (!n.read) markRead([n.id]).catch(() => {});
    nav(`/f/${n.fileId}`);
  };

  return (
    <div className="menu" ref={ref}>
      <button className="ghost bell" aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} aria-expanded={open} onClick={toggle}>
        <Bell size={18} />
        {unread > 0 && <span className="bell-badge" aria-hidden="true">{unread > 9 ? '9+' : unread}</span>}
      </button>
      {open && (
        <div className="menu-pop notif-pop" role="dialog" aria-label="Notifications">
          <div className="notif-head">
            <b>Notifications</b>
            {unread > 0 && <button className="link small" onClick={() => markRead(items.filter((n) => !n.read).map((n) => n.id)).catch(toastError)}>Mark all read</button>}
          </div>
          {!items.length && <p className="muted small notif-empty">Nothing yet. When someone shares a diagram with you or asks for access, it shows up here.</p>}
          <ul className="notif-list">
            {items.map((n) => {
              const st = n.requestId ? status[n.requestId] : undefined;
              return (
                <li key={n.id} className={n.read ? '' : 'unread'}>
                  <Avatar name={n.actorName ?? n.actorEmail ?? '?'} url={n.actorAvatar} size={30} />
                  <div className="notif-body">
                    <button className="notif-text" onClick={() => go(n)} disabled={!n.fileId || n.kind === 'access_declined'}>{text(n)}</button>
                    {n.message && <span className="share-msg">“{n.message}”</span>}
                    <span className="muted small">{timeAgo(n.createdAt)}</span>
                    {n.kind === 'access_request' && n.requestId && (
                      st && st !== 'pending'
                        ? <span className="muted small">{st === 'approved' ? 'Approved' : 'Declined'}</span>
                        : <RequestActions n={n} busy={busy === n.id} onAnswer={(ok, role) => answer(n, ok, role)} />
                    )}
                  </div>
                  <button className="ghost notif-clear" aria-label="Remove notification" onClick={() => clearNotification(n.id).catch(toastError)}><X size={14} /></button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function RequestActions({ n, busy, onAnswer }: { n: AppNotification; busy: boolean; onAnswer: (approve: boolean, role: ShareRole) => void }) {
  const [role, setRole] = useState<ShareRole>(n.role ?? 'viewer');
  return (
    <span className="notif-actions">
      <select aria-label="Access to give" value={role} onChange={(e) => setRole(e.target.value as ShareRole)}>
        <option value="viewer">Viewer</option><option value="editor">Editor</option>
      </select>
      <button disabled={busy} onClick={() => onAnswer(false, role)}>Decline</button>
      <button className="primary" disabled={busy} onClick={() => onAnswer(true, role)}><Check size={14} /> Approve</button>
    </span>
  );
}
