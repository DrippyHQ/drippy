import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { post } from '../lib/api.ts';
import { Logo } from '../components/Logo.tsx';

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const next = params.get('next') ?? '/';
  const [form, setForm] = useState({ name: '', email: params.get('email') ?? '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await post(`/auth/${mode}`, mode === 'login' ? { email: form.email, password: form.password } : form);
      await qc.invalidateQueries();
      nav(next, { replace: true });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const other = mode === 'login' ? '/signup' : '/login';
  return (
    <div className="auth">
      <form className="auth-card" onSubmit={submit}>
        <Logo size={36} />
        <h1>{mode === 'login' ? 'Welcome back' : 'Start your workspace'}</h1>
        <p className="muted">Open-source work management for agencies.</p>
        {mode === 'signup' && (
          <label>
            Your name
            <input required autoFocus value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </label>
        )}
        <label>
          Email
          <input
            type="email"
            required
            autoFocus={mode === 'login'}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
          />
        </label>
        <label>
          Password
          <input
            type="password"
            required
            minLength={mode === 'signup' ? 8 : 1}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
          />
        </label>
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy}>
          {mode === 'login' ? 'Sign in' : 'Create account'}
        </button>
        <p className="muted small">
          {mode === 'login' ? 'New to Drippy? ' : 'Already have an account? '}
          <Link to={`${other}?${params.toString()}`}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Link>
        </p>
      </form>
    </div>
  );
}
