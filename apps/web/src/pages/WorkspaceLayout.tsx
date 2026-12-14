import { QuickCapture } from '../components/QuickCapture.tsx';
import { UndoTrash } from '../components/UndoTrash.tsx';
import { Reminders } from './MyWork.tsx';
import { useCallback, useEffect, useState } from 'react';
import { useDismiss } from '../lib/useDismiss.ts';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { del, post, type Folder, type List, type Tree } from '../lib/api.ts';
import { useCan, useLiveUpdates, useNotifications, useSession, useTree, useWorkspace, useWsId, useWsMutation } from '../lib/queries.ts';
import { Logo } from '../components/Logo.tsx';
import { Icon } from '../components/Icon.tsx';
import { useTheme } from '../lib/theme.ts';
import { InlineInput } from '../components/InlineInput.tsx';
import { TimerPill } from '../components/TimeTracking.tsx';
import { VerifyEmailBanner } from './AccountPages.tsx';
import { CommandPalette } from '../components/CommandPalette.tsx';
import { CommandsProvider } from '../lib/commands.tsx';

export function WorkspaceLayout() {
  const ws = useWsId();
  const session = useSession();
  const workspace = useWorkspace(ws);
  useLiveUpdates(ws);
  const tree = useTree(ws).data;
  const me = workspace.data?.me;
  const destinations =
    tree?.lists.filter(
      (l) =>
        !l.archived &&
        !tree.spaces.find((s) => s.id === l.spaceId)?.archived &&
        (me?.isGuest ? me.editableListIds?.includes(l.id) : me?.permissions.includes('tasks.create')),
    ) ?? [];
  const [capture, setCapture] = useState(false);
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (
        e.key !== 'c' ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.repeat ||
        e.defaultPrevented ||
        (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable],dialog')
      )
        return;
      if (destinations.length) {
        e.preventDefault();
        setCapture(true);
      }
    }
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [destinations.length]);

  const navigate = useNavigate();
  // On phones the sidebar slides in over the page; any navigation closes it.
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();
  useEffect(() => setNavOpen(false), [location.pathname, location.search]);

  if (session.isLoading || workspace.isLoading) return <div className="center muted">Loading…</div>;
  if (session.error) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (workspace.error) return <Navigate to="/" replace />;

  return (
    <CommandsProvider>
      <div className={`shell${navOpen ? ' nav-open' : ''}`}>
        <Sidebar capture={destinations.length ? () => { setNavOpen(false); setCapture(true); } : undefined} />
        {capture && tree && destinations.length > 0 && <QuickCapture key={`capture-${ws}`} tree={tree} lists={destinations} onClose={()=>setCapture(false)} />}
        <UndoTrash key={ws} ws={ws} />
        {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}
        <main className="main">
          <div className="mobile-bar">
            <button className="icon-btn" onClick={() => setNavOpen(true)} aria-label="Open menu">
              <Icon name="menu" />
            </button>
            <Logo size={20} />
            <span className="ellipsis grow">{workspace.data?.workspace.name}</span>
            <TimerPill ws={ws} onOpen={(listId, taskId) => navigate(`/w/${ws}/l/${listId}?task=${taskId}`)} />
            <Link className="icon-btn" to={`/w/${ws}/inbox`} aria-label="Inbox">
              <Icon name="inbox" />
            </Link>
          </div>
          <VerifyEmailBanner />
          <Reminders ws={ws} />
          <Outlet />
        </main>
        <CommandPalette ws={ws} />
      </div>
    </CommandsProvider>
  );
}

function Sidebar({ capture }: { capture: (() => void) | undefined }) {
  const ws = useWsId();
  const nav = useNavigate();
  const qc = useQueryClient();
  const session = useSession();
  const workspace = useWorkspace(ws);
  const tree = useTree(ws);
  const can = useCan();
  const [switcher, setSwitcher] = useState(false);
  const switcherRef = useDismiss<HTMLDivElement>(switcher, useCallback(() => setSwitcher(false), []));
  const [search, setSearch] = useState('');
  const inbox = useNotifications(ws);
  const [addingSpace, setAddingSpace] = useState(false);
  const createSpace = useWsMutation(ws, (name: string) => post(`/w/${ws}/spaces`, { name }));
  const { theme, toggle: toggleTheme } = useTheme();

  async function logout() {
    await post('/auth/logout');
    qc.clear();
    nav('/login');
  }

  const me = workspace.data?.me;

  async function leave() {
    if (!me || !confirm(`Leave ${workspace.data?.workspace.name}? You lose access until someone invites you again.`)) return;
    try {
      await del(`/w/${ws}/members/${me.memberId}`);
      await qc.invalidateQueries();
      nav('/');
    } catch (err) {
      alert((err as Error).message);
    }
  }

  return (
    <aside className="sidebar">
      <div className="ws-switch" ref={switcherRef}>
        <button className="ws-name" onClick={() => setSwitcher((s) => !s)}>
          <Logo size={24} />
          <span className="ws-label">
            <span className="ws-title ellipsis">{workspace.data?.workspace.name}</span>
            <span className="ws-sub">{me?.isGuest ? 'Guest access' : me?.roleName}</span>
          </span>
          <span className="caret">
            <Icon name="chevd" size={14} />
          </span>
        </button>
        {switcher && (
          <div className="menu" onMouseLeave={() => setSwitcher(false)}>
            {session.data?.workspaces.map((w) => (
              <Link key={w.id} to={`/w/${w.id}`} className="menu-item" onClick={() => setSwitcher(false)}>
                {w.name} <span className="muted small">{w.roleName}</span>
              </Link>
            ))}
            <Link to="/new" className="menu-item">
              + New workspace
            </Link>
            <hr />
            <div className="menu-item muted small">{session.data?.user.email}</div>
            <Link to="/account" className="menu-item">
              Your account
            </Link>
            {me && (
              <button className="menu-item" onClick={() => void leave()}>
                Leave this workspace
              </button>
            )}
            <button className="menu-item" onClick={logout}>
              Sign out
            </button>
          </div>
        )}
      </div>

      {me?.isGuest && <div className="guest-note">You're a guest here. You see only what's been shared with you.</div>}

      <TimerPill ws={ws} onOpen={(listId, taskId) => nav(`/w/${ws}/l/${listId}?task=${taskId}`)} />
      <form
        className="side-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (search.trim()) nav(`/w/${ws}/search?q=${encodeURIComponent(search.trim())}`);
        }}
      >
        <Icon name="search" size={15} />
        <input type="search" aria-label="Search" placeholder="Search tasks and Lists" value={search} onChange={(e) => setSearch(e.target.value)} />
      </form>

      {capture && <button className="btn primary" onClick={capture}><Icon name="plus" /> Quick capture <kbd>C</kbd></button>}
      <nav className="side-nav">
        <NavLink end to={`/w/${ws}`}><Icon name="list" /> My Work</NavLink>
        {!me?.isGuest && can('tasks.delete') && <NavLink to={`/w/${ws}/trash`}><Icon name="trash" /> Trash</NavLink>}
        <NavLink to={`/w/${ws}/inbox`}>
          <Icon name="inbox" /> Inbox {!!inbox.data?.unread && <span className="badge">{inbox.data.unread}</span>}
        </NavLink>
        {can('members.manage') && (
          <NavLink to={`/w/${ws}/settings/members`}>
            <Icon name="users" /> People
          </NavLink>
        )}
        {can('members.manage') && (
          <NavLink to={`/w/${ws}/settings/roles`}>
            <Icon name="shield" /> Roles
          </NavLink>
        )}
        {!me?.isGuest && (
          <NavLink to={`/w/${ws}/settings/integrations`}>
            <Icon name="plug" /> Integrations
          </NavLink>
        )}
        {!me?.isGuest && (
          <NavLink to={`/w/${ws}/settings/assistants`}>
            <Icon name="spark" /> AI assistants
          </NavLink>
        )}
      </nav>

      <div className="side-head">
        <span>Spaces</span>
        {can('structure.manage') && (
          <button className="icon-btn" title="New Space" aria-label="New Space" onClick={() => setAddingSpace(true)}>
            <Icon name="plus" size={14} />
          </button>
        )}
      </div>
      <div className="tree">
        {tree.data?.spaces
          .filter((s) => !s.archived)
          .map((space) => (
            <SpaceNode key={space.id} spaceId={space.id} tree={tree.data!} />
          ))}
        {addingSpace && (
          <InlineInput
            placeholder="Space name"
            onDone={(name) => {
              setAddingSpace(false);
              if (name) createSpace.mutate(name);
            }}
          />
        )}
      </div>
      <div className="side-foot">
        <button
          className="icon-btn theme-toggle"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
          title={theme === 'dark' ? 'Light theme' : 'Dark theme'}
        >
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} />
          <span>{theme === 'dark' ? 'Light theme' : 'Dark theme'}</span>
        </button>
      </div>
    </aside>
  );
}

function SpaceNode({ spaceId, tree }: { spaceId: string; tree: Tree }) {
  const ws = useWsId();
  const can = useCan();
  const space = tree.spaces.find((s) => s.id === spaceId)!;
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState<null | 'folder' | 'list'>(null);
  const [menu, setMenu] = useState(false);
  const menuRef = useDismiss<HTMLSpanElement>(menu, useCallback(() => setMenu(false), []));
  const create = useWsMutation(ws, ({ kind, name }: { kind: 'folder' | 'list'; name: string }) =>
    post(`/w/${ws}/${kind}s`, { name, spaceId }),
  );
  const remove = useWsMutation(ws, () => del(`/w/${ws}/spaces/${spaceId}`));

  const folders = tree.folders.filter((f) => f.spaceId === spaceId && !f.parentFolderId && !f.archived);
  const lists = tree.lists.filter((l) => l.spaceId === spaceId && !l.folderId && !l.archived);

  return (
    <div className="tree-space">
      <div className="tree-row space-row">
        <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'}>
          <Icon name={open ? 'chevd' : 'chevr'} size={14} />
        </button>
        <span className="space-badge" style={{ background: space.color }}>
          {space.name.trim().charAt(0).toUpperCase()}
        </span>
        <NavLink className="grow ellipsis space-link" to={`/w/${ws}/s/${spaceId}`} title={`${space.name} overview`}>
          {space.name}
        </NavLink>
        {(can('structure.manage') || can('settings.manage')) && (
          <span className="row-actions" ref={menuRef}>
            <button className="icon-btn" onClick={() => setMenu(!menu)} title="Space options" aria-label="Space options">
              <Icon name="more" />
            </button>
            {menu && (
              <div className="menu right" onMouseLeave={() => setMenu(false)}>
                {can('structure.manage') && (
                  <>
                    <button className="menu-item" onClick={() => (setAdding('list'), setMenu(false))}>
                      New List
                    </button>
                    <button className="menu-item" onClick={() => (setAdding('folder'), setMenu(false))}>
                      New Folder
                    </button>
                  </>
                )}
                {can('settings.manage') && (
                  <Link className="menu-item" to={`/w/${ws}/settings/spaces/${spaceId}`} onClick={() => setMenu(false)}>
                    Statuses, fields and Drips
                  </Link>
                )}
                {can('structure.manage') && (
                  <button
                    className="menu-item danger"
                    onClick={() => confirm(`Delete the Space "${space.name}" and everything in it?`) && remove.mutate(undefined)}
                  >
                    Delete Space
                  </button>
                )}
              </div>
            )}
          </span>
        )}
      </div>
      {open && (
        <div className="tree-children">
          {folders.map((f) => (
            <FolderNode key={f.id} folder={f} tree={tree} />
          ))}
          {lists.map((l) => (
            <ListLink key={l.id} list={l} />
          ))}
          {adding && (
            <InlineInput
              placeholder={adding === 'list' ? 'List name' : 'Folder name'}
              onDone={(name) => {
                const kind = adding;
                setAdding(null);
                if (name) create.mutate({ kind, name });
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function FolderNode({ folder, tree }: { folder: Folder; tree: Tree }) {
  const ws = useWsId();
  const can = useCan();
  const [open, setOpen] = useState(true);
  const [adding, setAdding] = useState<null | 'folder' | 'list'>(null);
  const create = useWsMutation(ws, ({ kind, name }: { kind: 'folder' | 'list'; name: string }) =>
    post(`/w/${ws}/${kind}s`, kind === 'list' ? { name, spaceId: folder.spaceId, folderId: folder.id } : { name, spaceId: folder.spaceId, parentFolderId: folder.id }),
  );
  const remove = useWsMutation(ws, () => del(`/w/${ws}/folders/${folder.id}`));
  const children = tree.folders.filter((f) => f.parentFolderId === folder.id && !f.archived);
  const lists = tree.lists.filter((l) => l.folderId === folder.id && !l.archived);
  return (
    <div>
      <div className="tree-row">
        <button className="twisty" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={open ? 'Collapse' : 'Expand'}>
          <Icon name={open ? 'chevd' : 'chevr'} size={14} />
        </button>
        <span className="folder-icon">
          <Icon name="folder" size={15} />
        </span>
        <span className="grow ellipsis">{folder.name}</span>
        {can('structure.manage') && (
          <span className="row-actions hover-only">
            <button className="icon-btn" title="New List in folder" aria-label="New List in folder" onClick={() => setAdding('list')}>
              <Icon name="plus" size={14} />
            </button>
            <button className="icon-btn" title="New sub-folder" aria-label="New sub-folder" onClick={() => setAdding('folder')}>
              <Icon name="folder" size={14} />
            </button>
            <button
              className="icon-btn"
              title="Delete folder"
              onClick={() => confirm(`Delete the Folder "${folder.name}" and everything in it?`) && remove.mutate(undefined)}
            >
              <Icon name="x" size={14} />
            </button>
          </span>
        )}
      </div>
      {open && (
        <div className="tree-children">
          {children.map((f) => (
            <FolderNode key={f.id} folder={f} tree={tree} />
          ))}
          {lists.map((l) => (
            <ListLink key={l.id} list={l} />
          ))}
          {adding && (
            <InlineInput
              placeholder={adding === 'list' ? 'List name' : 'Folder name'}
              onDone={(name) => {
                const kind = adding;
                setAdding(null);
                if (name) create.mutate({ kind, name });
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ListLink({ list }: { list: List }) {
  const ws = useWsId();
  return (
    <NavLink to={`/w/${ws}/l/${list.id}`} className="tree-row list-link">
      <span className="list-dot">
        <Icon name="list" size={15} />
      </span>
      <span className="grow ellipsis">{list.name}</span>
    </NavLink>
  );
}
