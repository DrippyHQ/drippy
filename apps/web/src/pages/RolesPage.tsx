import { PERMISSIONS, type Permission } from '@drippy/shared';
import { useRoles, useWsId } from '../lib/queries.ts';

const PERMS = Object.entries(PERMISSIONS) as [Permission, string][];

/** What each built-in role can do. Roles are fixed; give people a role from People. */
export function RolesPage() {
  const ws = useWsId();
  const roles = useRoles(ws);

  return (
    <div className="settings">
      <h1>Roles</h1>
      <p className="muted">
        Every workspace has these four roles. Choose someone's role on the People page. Client guests also need something shared
        with them there.
      </p>
      <div className="table-scroll">
        <table className="table roles">
          <thead>
            <tr>
              <th />
              {roles.data?.map((r) => (
                <th key={r.id}>
                  {r.name}
                  <div className="muted small">{r.kind === 'guest' ? 'sees what is shared' : 'sees everything'}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {PERMS.map(([p, label]) => (
              <tr key={p}>
                <td>{label}</td>
                {roles.data?.map((r) => (
                  <td key={r.id} className="center-cell">
                    {r.permissions.includes(p) ? '✓' : <span className="muted">–</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
