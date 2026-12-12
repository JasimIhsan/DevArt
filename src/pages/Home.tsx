import { useCallback } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toastError, toggleTheme, useLoad, useTheme } from '../lib/ui.ts';
import { createFile, createFromTemplate, listFiles } from '../lib/files.ts';
import { listFolders } from '../lib/folders.ts';
import { templateById } from '../core/templates.ts';
import { UserMenu } from '../components/UserMenu.tsx';
import { Icon, Logo } from '../components/ui.tsx';
import { InstallButton } from '../pwa.tsx';
import { TemplatePicker } from '../components/TemplatePicker.tsx';
import { FileBrowser } from '../components/FileBrowser.tsx';
import { FolderIcon } from '../components/FolderIcon.tsx';
import { NotificationBell } from '../components/NotificationBell.tsx';
import { SharedWithMe } from '../components/SharedWithMe.tsx';
import { useSession } from '../lib/auth.ts';

const loadLibrary = () => Promise.all([listFiles(), listFolders()]).then(([files, folders]) => ({ files, folders }));

export function HomePage() {
  const theme = useTheme();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, error, reload } = useLoad('library', loadLibrary);

  // The open folder lives in the URL (?folder=…), so the back button and links work. A folder that no longer exists means the top level.
  const session = useSession();
  const tab = params.get('view') === 'shared' ? 'shared' : 'mine';
  const asked = params.get('folder');
  const folderId = asked && data?.folders.some((f) => f.id === asked) ? asked : null;
  const folder = data?.folders.find((f) => f.id === folderId);
  const openFolder = useCallback((id: string | null) => setParams(id ? { folder: id } : {}), [setParams]);

  const drawManually = () => createFile('Untitled architecture', [], folderId).then((id) => nav(`/f/${id}`)).catch(toastError);
  const startDatabase = (id: string) => { const t = templateById(id); if (t) createFromTemplate(t, folderId).then((fid) => nav(`/f/${fid}`)).catch(toastError); };

  return (
    <div className="home">
      <header className="home-bar">
        <InstallButton />
        <NotificationBell />
        <button className="ghost" aria-label="Switch theme" onClick={toggleTheme}><Icon name={theme === 'dark' ? 'sun' : 'moon'} /></button>
        <UserMenu />
      </header>
      <main className="home-main">
        <div className="home-hero">
          <Logo large />
          <p>Design and visualize system architectures effortlessly.</p>
        </div>
        <div className="choices wide">
          <button className="choice" onClick={drawManually}>
            <Icon name="pen" size={24} />
            <b>Draw Manually</b>
            <span>Build architecture diagrams using a visual editor.</span>
          </button>
          <button className="choice" onClick={() => startDatabase('blank-database')}>
            <Icon name="database" size={24} />
            <b>Design a database</b>
            <span>Tables, columns and relationships, with SQL out.</span>
          </button>
          <button className="choice" onClick={() => startDatabase('blank-documents')}>
            <Icon name="folder" size={24} />
            <b>Design documents</b>
            <span>Collections, nested fields and references for MongoDB-style data.</span>
          </button>
        </div>
        {tab === 'mine' && folder && (
          <p className="new-into muted small">
            New diagrams go into <FolderIcon icon={folder.icon} color={folder.color} size={14} tile={false} /> <b>{folder.name}</b>
            <button className="link" onClick={() => openFolder(null)}>Use the top level</button>
          </p>
        )}
        {error && <p className="warn small" role="alert">Couldn't load your diagrams: {error}</p>}
        <div className="home-tabs" role="tablist" aria-label="Diagrams">
          <button role="tab" aria-selected={tab === 'mine'} onClick={() => setParams({})}>My diagrams</button>
          <button role="tab" aria-selected={tab === 'shared'} onClick={() => setParams({ view: 'shared' })}>Shared with me</button>
        </div>
        {tab === 'shared' && session && <SharedWithMe theme={theme} myId={session.user.id} />}
        {tab === 'mine' && data && (
          <FileBrowser files={data.files} folders={data.folders} folderId={folderId} theme={theme}
            onOpenFolder={openFolder} onChanged={reload} onNewDiagram={drawManually} />
        )}
        <TemplatePicker folderId={folderId} />
      </main>
    </div>
  );
}
