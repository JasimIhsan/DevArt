// "Shared with me" on the home page: diagrams other people shared, or whose link you opened. Updates live when
// someone shares a diagram or approves a request.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Eye, Pencil, Search, Users } from 'lucide-react';
import type { Theme } from '../core/types.ts';
import { svgDataUrl } from '../lib/export.ts';
import { onNotification } from '../lib/notifications.ts';
import { listSharedWithMe, removeMember, type SharedFile } from '../lib/sharing.ts';
import { timeAgo, toast, toastError, useLoad } from '../lib/ui.ts';
import { confirmDialog } from './ConfirmDialog.tsx';
import { Menu } from './ui.tsx';

function Thumb({ file, theme }: { file: SharedFile; theme: Theme }) {
  const src = useMemo(() => svgDataUrl(file.elements, { theme }), [file.id, file.updatedAt, theme]);
  return <img loading="lazy" alt="" src={src} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} />;
}

export function SharedWithMe({ theme, myId }: { theme: Theme; myId: string }) {
  const { data, error, reload } = useLoad('shared-with-me', listSharedWithMe);
  const [query, setQuery] = useState('');
  useEffect(() => onNotification((n) => { if (n.kind === 'shared' || n.kind === 'access_granted') reload(); }), []);

  const leave = async (f: SharedFile) => {
    if (!(await confirmDialog({ title: `Remove "${f.title}"?`, message: "You'll lose access. The owner can share it with you again.", confirmLabel: 'Remove', danger: true }))) return;
    removeMember(f.id, myId).then(() => { toast('Removed from Shared with me'); reload(); }).catch(toastError);
  };

  const shown = (data ?? []).filter((f) => !query.trim() || `${f.title} ${f.ownerName ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <section className="recent fb" aria-label="Shared with me">
      <div className="fb-toolbar">
        <label className="fb-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" placeholder="Search shared diagrams or owners" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search shared diagrams" />
        </label>
      </div>
      {error && <p className="warn small" role="alert">Couldn't load shared diagrams: {error}</p>}
      {data && !shown.length && (
        <div className="fb-empty muted">
          <Users size={20} /><br />
          {query ? 'Nothing matches.' : 'Nothing shared with you yet. Diagrams people share with you, or whose link you open, appear here.'}
        </div>
      )}
      {!!shown.length && (
        <div className="file-grid">
          {shown.map((f) => (
            <div key={f.id} className="file-card">
              <Link to={`/f/${f.id}`} className="file-open">
                <div className="thumb"><Thumb file={f} theme={theme} /></div>
                <div className="file-meta">
                  <b className="truncate">{f.title}</b>
                  <span className="muted small truncate shared-meta">
                    {f.role === 'editor' ? <Pencil size={11} aria-label="Can edit" /> : <Eye size={11} aria-label="Can view" />}
                    {f.ownerName ?? 'Someone'} · {timeAgo(f.updatedAt)}
                  </span>
                </div>
              </Link>
              <div className="file-menu"><Menu label={`${f.title} options`} items={[{ label: 'Remove from my list', danger: true, onClick: () => leave(f) }]} /></div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
