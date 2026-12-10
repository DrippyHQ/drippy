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
  /** Set when the account has two-factor on: the second step asks for a code. */
  const [challenge, setChallenge] = useState('');
  const [code, setCode] = useState('');

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (challenge) {
        await post('/auth/login/2fa', { challenge, code });
      } else {
        const res = await post<{ twoFactorRequired?: boolean; challenge?: string }>(
          `/auth/${mode}`,
          mode === 'login' ? { email: form.email, password: form.password } : form,
        );
        if (res.twoFactorRequired && res.challenge) {
          setChallenge(res.challenge);
          return;
        }
      }
      await qc.invalidateQueries();
      nav(next, { replace: true });
    } catch (err) {
      setError((err as Error).message);
      if ((err as { code?: string }).code === 'challenge_expired') {
        setChallenge('');
        setCode('');
      }
    } finally {
      setBusy(false);
    }
  }

  const other = mode === 'login' ? '/signup' : '/login';
  if (challenge)
    return (
      <div className="auth">
        <form className="auth-card" onSubmit={submit}>
          <Logo size={36} />
          <h1>Two-factor check</h1>
          <p className="muted">Enter the 6-digit code from your authenticator app, or one of your recovery codes.</p>
          <label>
            Code
            <input
              required
              autoFocus
              autoComplete="one-time-code"
              inputMode="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
            />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>
            Verify
          </button>
          <button type="button" className="link small" onClick={() => (setChallenge(''), setCode(''), setError(''))}>
            Back to sign in
          </button>
        </form>
      </div>
    );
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
        {mode === 'login' && (
          <p className="muted small">
            <Link to={`/forgot-password?email=${encodeURIComponent(form.email)}`}>Forgot your password?</Link>
          </p>
        )}
        <p className="muted small">
          {mode === 'login' ? 'New to Drippy? ' : 'Already have an account? '}
          <Link to={`${other}?${params.toString()}`}>{mode === 'login' ? 'Create an account' : 'Sign in'}</Link>
        </p>
      </form>
    </div>
  );
}
