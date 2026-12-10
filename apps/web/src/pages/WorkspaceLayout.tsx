import { useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { del, post, type Folder, type List, type Tree } from '../lib/api.ts';
import { useCan, useLiveUpdates, useNotifications, useSession, useTree, useWorkspace, useWsId, useWsMutation } from '../lib/queries.ts';
import { Logo } from '../components/Logo.tsx';
import { InlineInput } from '../components/InlineInput.tsx';
import { VerifyEmailBanner } from './AccountPages.tsx';

export function WorkspaceLayout() {
  const ws = useWsId();
  const session = useSession();
  const workspace = useWorkspace(ws);
  useLiveUpdates(ws);

  if (session.isLoading || workspace.isLoading) return <div className="center muted">Loading…</div>;
  if (session.error) return <Navigate to={`/login?next=${encodeURIComponent(location.pathname)}`} replace />;
  if (workspace.error) return <Navigate to="/" replace />;

  return (
    <div className="shell">
      <Sidebar />
      <main className="main">
        <VerifyEmailBanner />
        <Outlet />
      </main>
    </div>
  );
}

export function WorkspaceHome() {
  const ws = useWsId();
  const tree = useTree(ws);
  const first = tree.data?.lists.find((l) => !l.archived);
  if (first) return <Navigate to={`/w/${ws}/l/${first.id}`} replace />;
  return (
    <div className="empty">
      <h2>Nothing here yet</h2>
      <p className="muted">Create a Space and a List from the sidebar to get started.</p>
    </div>
  );
}

function Sidebar() {
  const ws = useWsId();
  const nav = useNavigate();
  const qc = useQueryClient();
  const session = useSession();
  const workspace = useWorkspace(ws);
  const tree = useTree(ws);
  const can = useCan();
  const [switcher, setSwitcher] = useState(false);
  const [search, setSearch] = useState('');
  const inbox = useNotifications(ws);
  const [addingSpace, setAddingSpace] = useState(false);
  const createSpace = useWsMutation(ws, (name: string) => post(`/w/${ws}/spaces`, { name }));

  async function logout() {
    await post('/auth/logout');
    qc.clear();
    nav('/login');
  }

  const me = workspace.data?.me;
  return (
    <aside className="sidebar">
      <div className="ws-switch">
        <button className="ws-name" onClick={() => setSwitcher((s) => !s)}>
          <Logo size={22} />
          <span>{workspace.data?.workspace.name}</span>
          <span className="caret">▾</span>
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
            <button className="menu-item" onClick={logout}>
              Sign out
            </button>
          </div>
        )}
      </div>

      {me?.isGuest && <div className="guest-note">You're a guest here. You see only what's been shared with you.</div>}

      <form
        className="side-search"
        onSubmit={(e) => {
          e.preventDefault();
          if (search.trim()) nav(`/w/${ws}/search?q=${encodeURIComponent(search.trim())}`);
        }}
      >
        <input type="search" placeholder="Search tasks and Lists" value={search} onChange={(e) => setSearch(e.target.value)} />
      </form>

      <nav className="side-nav">
        <NavLink to={`/w/${ws}/inbox`}>
          Inbox {!!inbox.data?.unread && <span className="badge">{inbox.data.unread}</span>}
        </NavLink>
        {can('members.manage') && <NavLink to={`/w/${ws}/settings/members`}>People</NavLink>}
        {can('members.manage') && <NavLink to={`/w/${ws}/settings/roles`}>Roles</NavLink>}
        {!me?.isGuest && <NavLink to={`/w/${ws}/settings/integrations`}>Integrations</NavLink>}
      </nav>

      <div className="side-head">
        <span>Spaces</span>
        {can('structure.manage') && (
          <button className="icon-btn" title="New Space" onClick={() => setAddingSpace(true)}>
            +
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
  const create = useWsMutation(ws, ({ kind, name }: { kind: 'folder' | 'list'; name: string }) =>
    post(`/w/${ws}/${kind}s`, { name, spaceId }),
  );
  const remove = useWsMutation(ws, () => del(`/w/${ws}/spaces/${spaceId}`));

  const folders = tree.folders.filter((f) => f.spaceId === spaceId && !f.parentFolderId && !f.archived);
  const lists = tree.lists.filter((l) => l.spaceId === spaceId && !l.folderId && !l.archived);

  return (
    <div className="tree-space">
      <div className="tree-row space-row">
        <button className="twisty" onClick={() => setOpen(!open)}>
          {open ? '▾' : '▸'}
        </button>
        <span className="space-dot" style={{ background: space.color }} />
        <span className="grow ellipsis">{space.name}</span>
        {(can('structure.manage') || can('settings.manage')) && (
          <span className="row-actions">
            <button className="icon-btn" onClick={() => setMenu(!menu)} title="Space options">
              ⋯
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
        <button className="twisty" onClick={() => setOpen(!open)}>
          {open ? '▾' : '▸'}
        </button>
        <span className="folder-icon">▤</span>
        <span className="grow ellipsis">{folder.name}</span>
        {can('structure.manage') && (
          <span className="row-actions hover-only">
            <button className="icon-btn" title="New List in folder" onClick={() => setAdding('list')}>
              +
            </button>
            <button className="icon-btn" title="New sub-folder" onClick={() => setAdding('folder')}>
              ▤
            </button>
            <button
              className="icon-btn"
              title="Delete folder"
              onClick={() => confirm(`Delete the Folder "${folder.name}" and everything in it?`) && remove.mutate(undefined)}
            >
              ×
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
      <span className="list-dot">•</span>
      <span className="grow ellipsis">{list.name}</span>
    </NavLink>
  );
}
