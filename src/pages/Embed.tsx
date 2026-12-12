// /e/<id>: the diagram alone, view only, for iframes in documents and for opening from an embedded image.
// Pan, zoom, fit and full screen work; anything more opens DevArt itself (where people can ask for edit access).
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { ExternalLink, Lock, Moon, Sun } from 'lucide-react';
import { Canvas } from '../components/Canvas.tsx';
import { Logo } from '../components/ui.tsx';
import { openFile } from '../lib/sharing.ts';
import { useLoad, useTheme } from '../lib/ui.ts';
import type { Theme } from '../core/types.ts';

/**
 * The viewer's own light or dark: dark unless the address says ?theme=light, switchable with a button.
 * It only paints this page and never changes the theme saved for DevArt itself, which comes back on leaving.
 */
function useEmbedTheme(): [Theme, () => void] {
  const [params] = useSearchParams();
  const app = useTheme();
  const [theme, setTheme] = useState<Theme>(params.get('theme') === 'light' ? 'light' : 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    return () => { document.documentElement.dataset.theme = app; };
  }, [theme, app]);
  return [theme, () => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))];
}
import { FullscreenButton, useFileDoc } from './Editor.tsx';

export function EmbedPage() {
  const { id } = useParams();
  const [theme, toggleTheme] = useEmbedTheme();
  const { data: file, error } = useLoad(`embed:${id}`, () => openFile(id!));
  const open = `${location.origin}/f/${id}`;
  if (error || file === null || (file && file.role === null)) {
    return (
      <div className="center embed-msg">
        <div>
          <span className="no-access-icon"><Lock size={20} /></span>
          <h2>{file === null ? 'Diagram not found' : error ? "Couldn't load this diagram" : 'Private DevArt diagram'}</h2>
          {file !== null && <a href={open} target="_blank" rel="noopener">Open in DevArt to ask for access <ExternalLink size={13} /></a>}
        </div>
      </div>
    );
  }
  if (!file) return <div className="center muted">Loading…</div>;
  return <EmbedView id={file.id} title={file.title} elements={file.elements} open={open} theme={theme} onToggleTheme={toggleTheme} />;
}

function EmbedView({ id, title, elements, open, theme, onToggleTheme }: {
  id: string; title: string; elements: Parameters<typeof useFileDoc>[0]['elements']; open: string; theme: Theme; onToggleTheme: () => void;
}) {
  const { doc } = useFileDoc({ id, title, elements }, false);
  const [selected, setSelected] = useState<string | null>(null);
  return (
    <div className="embed">
      <header className="embed-bar">
        <b className="truncate">{title}</b>
        <span className="view-chip">View only</span>
        <div className="grow" />
        <button className="ghost" aria-label={theme === 'dark' ? 'Switch to light' : 'Switch to dark'} title={theme === 'dark' ? 'Light mode' : 'Dark mode'} onClick={onToggleTheme}>
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
        <FullscreenButton target={() => document.querySelector('.embed')} />
        <a className="embed-open" href={open} target="_blank" rel="noopener" title="Open in DevArt"><Logo /> <ExternalLink size={13} /></a>
      </header>
      <div className="editor-body">
        <Canvas doc={doc} theme={theme} synced selected={selected} onSelect={setSelected} diagramSelection={null} onDiagramSelection={() => {}} readOnly />
      </div>
    </div>
  );
}
