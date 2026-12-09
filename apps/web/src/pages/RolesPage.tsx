import { useState } from 'react';
import { PERMISSIONS, type Permission } from '@drippy/shared';
import { del, patch, post, type Role } from '../lib/api.ts';
import { useRoles, useWsId, useWsMutation } from '../lib/queries.ts';

const PERMS = Object.entries(PERMISSIONS) as [Permission, string][];

export function RolesPage() {
  const ws = useWsId();
  const roles = useRoles(ws);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'member' | 'guest'>('member');
  const create = useWsMutation(ws, () => post(`/w/${ws}/roles`, { name, kind, permissions: [] }));
  const update = useWsMutation(ws, ({ id, permissions }: { id: string; permissions: string[] }) => patch(`/w/${ws}/roles/${id}`, { permissions }));
  const remove = useWsMutation(ws, (id: string) => del(`/w/${ws}/roles/${id}`));
  const onError = (e: Error) => alert(e.message);

  const toggle = (r: Role, p: string, on: boolean) =>
    update.mutate({ id: r.id, permissions: on ? [...r.permissions, p] : r.permissions.filter((x) => x !== p) }, { onError });

  return (
    <div className="settings">
      <h1>Roles</h1>
      <p className="muted">
        A role is a named set of permissions, stored as data. Changes apply at once. Guest roles also need something shared with them, from People.
      </p>
      <div className="table-scroll">
        <table className="table roles">
          <thead>
            <tr>
              <th />
              {roles.data?.map((r) => (
                <th key={r.id}>
                  {r.name}
                  <div className="muted small">{r.kind}</div>
                  {!r.systemKey && (
                    <button className="link small danger" onClick={() => confirm(`Delete the role "${r.name}"?`) && remove.mutate(r.id, { onError })}>
                      delete
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERMS.map(([p, label]) => (
              <tr key={p}>
                <td>
                  {label}
                  <div className="muted small mono">{p}</div>
                </td>
                {roles.data?.map((r) => (
                  <td key={r.id} className="center-cell">
                    <input
                      type="checkbox"
                      checked={r.permissions.includes(p)}
                      disabled={r.systemKey === 'owner'}
                      onChange={(e) => toggle(r, p, e.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <form
        className="row gap card-box"
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate(undefined, { onSuccess: () => setName(''), onError });
        }}
      >
        <input required placeholder="New role name, e.g. Freelancer" value={name} onChange={(e) => setName(e.target.value)} />
        <select value={kind} onChange={(e) => setKind(e.target.value as 'member' | 'guest')}>
          <option value="member">Member role (sees everything)</option>
          <option value="guest">Guest role (sees what's shared)</option>
        </select>
        <button className="btn primary">Add role</button>
      </form>
    </div>
  );
}
