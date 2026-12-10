import { useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useQuery } from '@tanstack/react-query';
import { get, post } from '../lib/api.ts';
import { Logo } from '../components/Logo.tsx';

export function AuthPage({ mode }: { mode: 'login' | 'signup' }) {
  const nav = useNavigate();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const next = params.get('next') ?? '/';
  const [form, setForm] = useState({ name: '', email: params.get('email') ?? '', password: '' });
  const [error, setError] = useState(GOOGLE_ERRORS[params.get('error') ?? ''] ?? '');
  const [busy, setBusy] = useState(false);
  /** Set when the account has two-factor on: the second step asks for a code. Google sign-in passes it in the URL. */
  const [challenge, setChallenge] = useState(params.get('challenge') ?? '');
  const providers = useQuery({ queryKey: ['auth-providers'], queryFn: () => get<{ google: boolean }>('/auth/providers'), staleTime: Infinity });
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
        {providers.data?.google && (
          <>
            <div className="auth-or muted small">or</div>
            {/* A full page load: the server redirects to Google and back. */}
            <a className="btn google-btn" href={`/api/auth/google?next=${encodeURIComponent(next)}`}>
              <GoogleMark /> Continue with Google
            </a>
          </>
        )}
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

const GOOGLE_ERRORS: Record<string, string> = {
  google: 'Signing in with Google did not work. Please try again.',
  google_cancelled: 'Google sign-in was cancelled.',
  google_unverified: 'Google has not confirmed that email address yet.',
  google_off: 'Google sign-in is not set up on this server.',
};

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.9 6.1C12.5 13.6 17.8 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z" />
      <path fill="#FBBC05" d="M10.6 28.6c-.5-1.4-.8-3-.8-4.6s.3-3.2.8-4.6l-7.9-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.2 1.5-5 2.3-8.2 2.3-6.2 0-11.5-4.1-13.4-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
    </svg>
  );
}
