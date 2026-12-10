import { useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { del, get, patch, post, put, type Invite, type Member, type Share, type Tree } from '../lib/api.ts';
import { Face } from '../components/TaskBits.tsx';
import { useMembers, useRoles, useTree, useWsId, useWsMutation, useSession } from '../lib/queries.ts';

export function MembersPage() {
  const ws = useWsId();
  const members = useMembers(ws);
  const roles = useRoles(ws);
  const tree = useTree(ws);
  const session = useSession();
  const invites = useQuery({ queryKey: ['ws', ws, 'invites'], queryFn: () => get<{ invites: Invite[] }>(`/w/${ws}/invites`).then((r) => r.invites) });
  const [editingShares, setEditingShares] = useState<Member | null>(null);

  const setRole = useWsMutation(ws, ({ id, roleId }: { id: string; roleId: string }) => patch(`/w/${ws}/members/${id}`, { roleId }));
  const remove = useWsMutation(ws, (id: string) => del(`/w/${ws}/members/${id}`));
  const revoke = useWsMutation(ws, (id: string) => del(`/w/${ws}/invites/${id}`));
  const onError = (e: Error) => alert(e.message);

  const roleName = (id: string) => roles.data?.find((r) => r.id === id)?.name ?? '';

  return (
    <div className="settings">
      <h1>People</h1>
      <p className="muted">Members see every Space. Client guests see only what you share with them, and are always free.</p>

      <InviteForm ws={ws} tree={tree.data} />

      <table className="table">
        <thead>
          <tr>
            <th>Name</th>
            <th>Email</th>
            <th>Role</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {members.data?.map((m) => (
            <tr key={m.id}>
              <td>
                <span className="row gap">
                  <Face member={m} />
                  {m.name} {m.userId === session.data?.user.id && <span className="muted small">(you)</span>}
                </span>
              </td>
              <td className="muted">{m.email}</td>
              <td>
                <select value={m.roleId} onChange={(e) => setRole.mutate({ id: m.id, roleId: e.target.value }, { onError })}>
                  {roles.data?.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                      {r.kind === 'guest' ? ' (guest)' : ''}
                    </option>
                  ))}
                </select>
              </td>
              <td className="right">
                {m.kind === 'guest' && (
                  <button className="btn small ghost" onClick={() => setEditingShares(m)}>
                    What they see
                  </button>
                )}
                <button className="btn small ghost danger" onClick={() => confirm(`Remove ${m.name}?`) && remove.mutate(m.id, { onError })}>
                  Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {!!invites.data?.length && (
        <>
          <h2>Pending invites</h2>
          <table className="table">
            <tbody>
              {invites.data.map((i) => (
                <tr key={i.id}>
                  <td>{i.email}</td>
                  <td className="muted">{roleName(i.roleId)}</td>
                  <td className="muted small">expires {new Date(i.expiresAt).toLocaleDateString()}</td>
                  <td className="right">
                    <button className="btn small ghost" onClick={() => revoke.mutate(i.id)}>
                      Revoke
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      {editingShares && tree.data && <SharesDialog ws={ws} member={editingShares} tree={tree.data} onClose={() => setEditingShares(null)} />}
    </div>
  );
}

function InviteForm({ ws, tree }: { ws: string; tree: Tree | undefined }) {
  const roles = useRoles(ws);
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState('');
  const [shares, setShares] = useState<Share[]>([]);
  const [link, setLink] = useState('');
  const [emailed, setEmailed] = useState('');
  const [error, setError] = useState('');
  const create = useWsMutation(ws, () => post<{ link: string; emailed: boolean }>(`/w/${ws}/invites`, { email, roleId: chosen, shares }));

  const memberRole = roles.data?.find((r) => r.systemKey === 'member');
  const chosen = roleId || memberRole?.id || '';
  const isGuest = roles.data?.find((r) => r.id === chosen)?.kind === 'guest';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await create.mutateAsync(undefined);
      setLink(res.link);
      setEmailed(res.emailed ? email : '');
      setEmail('');
      setShares([]);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <form className="card-box" onSubmit={submit}>
      <div className="row gap wrap">
        <input type="email" required placeholder="name@client.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <select value={chosen} onChange={(e) => setRoleId(e.target.value)}>
          {roles.data?.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
              {r.kind === 'guest' ? ' (guest)' : ''}
            </option>
          ))}
        </select>
        <button className="btn primary" disabled={isGuest && shares.length === 0}>
          Send invite
        </button>
      </div>
      {isGuest && tree && (
        <div className="share-pick">
          <p className="muted small">Choose what this guest can see:</p>
          <SharePicker tree={tree} value={shares} onChange={setShares} />
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {link && (
        <p className="invite-link">
          {emailed ? `We emailed the invite to ${emailed}. You can also send them this link:` : 'Email is not set up on this server, so send them this link yourself:'}{' '}
          <code>{link}</code>{' '}
          <button type="button" className="btn small" onClick={() => navigator.clipboard.writeText(link)}>
            Copy
          </button>
        </p>
      )}
    </form>
  );
}

function SharesDialog({ ws, member, tree, onClose }: { ws: string; member: Member; tree: Tree; onClose: () => void }) {
  const current = useQuery({
    queryKey: ['ws', ws, 'shares', member.id],
    queryFn: () => get<{ shares: Share[] }>(`/w/${ws}/members/${member.id}/shares`).then((r) => r.shares),
  });
  const [draft, setDraft] = useState<Share[] | null>(null);
  const save = useWsMutation(ws, (shares: Share[]) => put(`/w/${ws}/members/${member.id}/shares`, { shares }));
  const value = draft ?? current.data ?? [];
  return (
    <div className="modal-scrim" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h2>What {member.name} can see</h2>
        <SharePicker tree={tree} value={value} onChange={setDraft} />
        <div className="row gap right">
          <button className="btn ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn primary" onClick={() => save.mutate(value, { onSuccess: onClose, onError: (e) => alert(e.message) })}>
            Save
          </button>
        </div>
      </div>
    </div>
  );
}

/** Tick Spaces, Folders or Lists to share, and whether the guest may comment or edit. */
function SharePicker({ tree, value, onChange }: { tree: Tree; value: Share[]; onChange: (s: Share[]) => void }) {
  const find = (type: Share['scopeType'], id: string) => value.find((s) => s.scopeType === type && s.scopeId === id);
  const toggle = (type: Share['scopeType'], id: string, on: boolean) =>
    onChange(on ? [...value, { scopeType: type, scopeId: id, canEdit: false, canComment: true }] : value.filter((s) => !(s.scopeType === type && s.scopeId === id)));
  const setLevel = (type: Share['scopeType'], id: string, level: string) =>
    onChange(
      value.map((s) =>
        s.scopeType === type && s.scopeId === id ? { ...s, canEdit: level === 'edit', canComment: level !== 'view' } : s,
      ),
    );
  const levelOf = (s: Share) => (s.canEdit ? 'edit' : s.canComment === false ? 'view' : 'comment');

  const Item = ({ type, id, name, depth }: { type: Share['scopeType']; id: string; name: string; depth: number }) => {
    const s = find(type, id);
    return (
      <div className="share-row" style={{ paddingLeft: depth * 18 }}>
        <label>
          <input type="checkbox" checked={!!s} onChange={(e) => toggle(type, id, e.target.checked)} />
          <span className="muted small">{type}</span> {name}
        </label>
        {s && (
          <select value={levelOf(s)} onChange={(e) => setLevel(type, id, e.target.value)}>
            <option value="view">Can view</option>
            <option value="comment">Can view and comment</option>
            <option value="edit">Can edit tasks</option>
          </select>
        )}
      </div>
    );
  };

  const renderFolder = (folderId: string, depth: number): React.ReactNode => {
    const f = tree.folders.find((x) => x.id === folderId)!;
    return (
      <div key={f.id}>
        <Item type="folder" id={f.id} name={f.name} depth={depth} />
        {tree.folders.filter((x) => x.parentFolderId === f.id).map((x) => renderFolder(x.id, depth + 1))}
        {tree.lists.filter((l) => l.folderId === f.id).map((l) => (
          <Item key={l.id} type="list" id={l.id} name={l.name} depth={depth + 1} />
        ))}
      </div>
    );
  };

  return (
    <div className="share-picker">
      {tree.spaces.map((sp) => (
        <div key={sp.id}>
          <Item type="space" id={sp.id} name={sp.name} depth={0} />
          {tree.folders.filter((f) => f.spaceId === sp.id && !f.parentFolderId).map((f) => renderFolder(f.id, 1))}
          {tree.lists.filter((l) => l.spaceId === sp.id && !l.folderId).map((l) => (
            <Item key={l.id} type="list" id={l.id} name={l.name} depth={1} />
          ))}
        </div>
      ))}
    </div>
  );
}
