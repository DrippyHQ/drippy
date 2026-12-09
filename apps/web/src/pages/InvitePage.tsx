import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { get, post } from '../lib/api.ts';
import { useSession } from '../lib/queries.ts';
import { Logo } from '../components/Logo.tsx';

export function InvitePage() {
  const { token } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const session = useSession();
  const [error, setError] = useState('');
  const invite = useQuery({
    queryKey: ['invite', token],
    queryFn: () => get<{ invite: { email: string; workspaceName: string; roleName: string } }>(`/invites/${token}`).then((r) => r.invite),
  });

  async function accept() {
    try {
      const { workspaceId } = await post<{ workspaceId: string }>(`/invites/${token}/accept`);
      await qc.invalidateQueries();
      nav(`/w/${workspaceId}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  const back = encodeURIComponent(`/invite/${token}`);
  return (
    <div className="auth">
      <div className="auth-card">
        <Logo size={36} />
        {invite.isLoading && <p className="muted">Loading invite…</p>}
        {invite.error && <p className="error">{(invite.error as Error).message}</p>}
        {invite.data && (
          <>
            <h1>Join {invite.data.workspaceName}</h1>
            <p className="muted">
              You've been invited as <b>{invite.data.roleName}</b> ({invite.data.email}).
            </p>
            {session.data ? (
              <>
                {session.data.user.email !== invite.data.email && (
                  <p className="error">You're signed in as {session.data.user.email}. This invite is for {invite.data.email}.</p>
                )}
                <button className="btn primary" onClick={accept}>
                  Accept invite
                </button>
              </>
            ) : (
              <div className="row gap">
                <Link className="btn primary" to={`/signup?next=${back}&email=${encodeURIComponent(invite.data.email)}`}>
                  Create account
                </Link>
                <Link className="btn" to={`/login?next=${back}&email=${encodeURIComponent(invite.data.email)}`}>
                  Sign in
                </Link>
              </div>
            )}
            {error && <p className="error">{error}</p>}
          </>
        )}
      </div>
    </div>
  );
}
