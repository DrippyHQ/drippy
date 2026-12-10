import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../lib/api.ts';
import { useSession } from '../lib/queries.ts';
import { Logo } from '../components/Logo.tsx';
import { VerifyEmailBanner } from './AccountPages.tsx';

export function NewWorkspacePage() {
  const session = useSession();
  const nav = useNavigate();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState('');

  if (session.error) return <Navigate to="/login?next=/new" replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    try {
      const { workspace } = await post<{ workspace: { id: string } }>('/workspaces', { name });
      await qc.invalidateQueries({ queryKey: ['me'] });
      nav(`/w/${workspace.id}`);
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <>
      <VerifyEmailBanner />
      <div className="auth">
        <form className="auth-card" onSubmit={submit}>
          <Logo size={36} />
          <h1>Name your workspace</h1>
          <p className="muted">Usually your agency's name. You can change it later.</p>
          <label>
            Workspace name
            <input required autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="Northwind Studio" />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary">Create workspace</button>
        </form>
      </div>
    </>
  );
}
