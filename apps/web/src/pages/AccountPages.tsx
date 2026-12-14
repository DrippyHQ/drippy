import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import type { EmailPrefs } from '@drippy/shared';
import { del, get, patch, post, type Member, type User } from '../lib/api.ts';
import { Face } from '../components/TaskBits.tsx';
import { keys, useSession } from '../lib/queries.ts';
import { Logo } from '../components/Logo.tsx';

/** A small form that shows its own error and busy state. */
function useSubmit(fn: () => Promise<void>) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return { submit, error, busy };
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="auth">
      <div className="auth-card">
        <Logo size={36} />
        <h1>{title}</h1>
        {children}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- signed-out pages

export function ForgotPasswordPage() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [sent, setSent] = useState(false);
  const { submit, error, busy } = useSubmit(async () => {
    await post('/auth/password/forgot', { email });
    setSent(true);
  });
  return (
    <Card title="Reset your password">
      {sent ? (
        <p className="muted">
          If an account uses <b>{email}</b>, we've emailed it a link to choose a new password. The link works for one hour.
        </p>
      ) : (
        <form className="col gap" onSubmit={submit}>
          <p className="muted">We'll email you a link to choose a new password.</p>
          <label>
            Email
            <input type="email" required autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>
            Send reset link
          </button>
        </form>
      )}
      <p className="muted small">
        <Link to="/login">Back to sign in</Link>
      </p>
    </Card>
  );
}

export function ResetPasswordPage() {
  const { token } = useParams();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const { submit, error, busy } = useSubmit(async () => {
    await post('/auth/password/reset', { token, password });
    qc.clear();
    setDone(true);
  });
  return (
    <Card title="Choose a new password">
      {done ? (
        <>
          <p className="muted">Your password is changed and every device was signed out.</p>
          <Link className="btn primary" to="/login">
            Sign in
          </Link>
        </>
      ) : (
        <form className="col gap" onSubmit={submit}>
          <label>
            New password
            <input
              type="password"
              required
              minLength={8}
              autoFocus
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {error && <p className="error">{error}</p>}
          <button className="btn primary" disabled={busy}>
            Save password
          </button>
        </form>
      )}
    </Card>
  );
}

export function VerifyEmailPage() {
  const { token } = useParams();
  const qc = useQueryClient();
  const [state, setState] = useState<'working' | 'done' | string>('working');
  const ran = useRef(false);
  useEffect(() => {
    if (ran.current) return;
    ran.current = true;
    post('/auth/verify-email', { token })
      .then(() => qc.invalidateQueries({ queryKey: keys.me }))
      .then(() => setState('done'))
      .catch((err: Error) => setState(err.message));
  }, [token, qc]);
  return (
    <Card title="Confirm your email">
      {state === 'working' && <p className="muted">Checking your link…</p>}
      {state === 'done' && <p className="muted">Thanks, your email address is confirmed.</p>}
      {state !== 'working' && state !== 'done' && <p className="error">{state}</p>}
      <Link className="btn primary" to="/">
        Continue to Drippy
      </Link>
    </Card>
  );
}

/** Shown above the app while the signed-in person has not confirmed their email. */
export function VerifyEmailBanner() {
  const session = useSession();
  const [sent, setSent] = useState(false);
  const user = session.data?.user;
  if (!user || user.emailVerified) return null;
  return (
    <div className="banner">
      Confirm your email address ({user.email}) using the link we sent you
      {session.data?.requireEmailVerification ? ', before you create a workspace.' : '.'}{' '}
      {sent ? (
        <span className="muted">Sent. Check your inbox.</span>
      ) : (
        <button className="link" onClick={() => post('/auth/verify-email/resend').then(() => setSent(true))}>
          Send it again
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- the account page

export function AccountPage() {
  const session = useSession();
  const nav = useNavigate();
  if (session.error) return <Navigate to="/login?next=/account" replace />;
  if (!session.data) return <div className="center muted">Loading…</div>;
  const back = session.data.workspaces[0] ? `/w/${session.data.workspaces[0].id}` : '/new';
  return (
    <div className="account">
      <VerifyEmailBanner />
      <div className="settings">
        <p>
          <button className="link small" onClick={() => nav(back)}>
            ← Back to Drippy
          </button>
        </p>
        <h1>Your account</h1>
        <p className="muted">{session.data.user.email}</p>
        <PhotoForm user={session.data.user} />
        <ProfileForm name={session.data.user.name} />
        <EmailSettings on={session.data.notifyByEmail} prefs={session.data.emailPrefs} />
        {session.data.googleLinked && (
          <div className="card-box">
            <h2>Google</h2>
            <p className="muted small">You can sign in with your Google account ({session.data.user.email}).</p>
          </div>
        )}
        <PasswordForm hasPassword={session.data.hasPassword} />
        <TwoFactor enabled={session.data.twoFactor.enabled} left={session.data.twoFactor.recoveryCodesLeft} hasPassword={session.data.hasPassword} />
        <DeleteAccount email={session.data.user.email} hasPassword={session.data.hasPassword} twoFactor={session.data.twoFactor.enabled} />
      </div>
    </div>
  );
}

function PhotoForm({ user }: { user: User }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const { submit, error, busy } = useSubmit(async () => {
    const file = input.current?.files?.[0];
    if (!file) return;
    const body = new FormData();
    body.append('file', file);
    const res = await fetch('/api/me/avatar', { method: 'POST', body, credentials: 'same-origin' });
    input.current!.value = '';
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? `Upload failed (${res.status})`);
    await qc.invalidateQueries();
  });
  const remove = useSubmit(async () => {
    await del('/me/avatar');
    await qc.invalidateQueries();
  });
  return (
    <div className="card-box">
      <h2>Photo</h2>
      <div className="row gap">
        <Face userId={user.id} name={user.name} size={56} member={{ userId: user.id, name: user.name, avatarUrl: user.avatarUrl, kind: 'member' } as Member} />
        <button className="btn" disabled={busy} onClick={() => input.current?.click()}>
          {user.avatarUrl ? 'Change photo' : 'Add a photo'}
        </button>
        {user.avatarUrl && (
          <button className="btn ghost" disabled={remove.busy} onClick={() => void remove.submit()}>
            Remove
          </button>
        )}
        <input ref={input} type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden onChange={() => void submit()} />
      </div>
      <p className="muted small">PNG, JPEG, WebP or GIF, up to 2 MB. People in your workspaces see it.</p>
      {(error || remove.error) && <p className="error">{error || remove.error}</p>}
    </div>
  );
}

interface DeletionPlan {
  blocking: { id: string; name: string }[];
  alone: { id: string; name: string }[];
}

/** Deleting the account, behind its own button so it is never one click away. */
function DeleteAccount({ email, hasPassword, twoFactor }: { email: string; hasPassword: boolean; twoFactor: boolean }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<DeletionPlan | null>(null);
  const [form, setForm] = useState({ confirmEmail: '', password: '', code: '' });
  const { submit, error, busy } = useSubmit(async () => {
    await del('/me', {
      confirmEmail: form.confirmEmail,
      ...(hasPassword ? { password: form.password } : {}),
      ...(twoFactor ? { code: form.code } : {}),
    });
    qc.clear();
    nav('/login');
  });
  async function start() {
    setPlan(await get<DeletionPlan>('/me/deletion'));
    setOpen(true);
  }
  return (
    <div className="card-box danger-zone">
      <h2>Delete your account</h2>
      <p className="muted small">
        Your account, sign-ins, photo and notifications are deleted for good. Tasks and comments you wrote stay with your teams, without your name.
      </p>
      {!open ? (
        <button className="btn danger" onClick={() => void start()}>
          Delete my account…
        </button>
      ) : plan?.blocking.length ? (
        <p className="error">
          You're the only owner of {plan.blocking.map((w) => w.name).join(', ')}. Make someone else an owner first, or delete{' '}
          {plan.blocking.length === 1 ? 'that workspace' : 'those workspaces'}.
        </p>
      ) : (
        <form onSubmit={submit} className="stack">
          {!!plan?.alone.length && (
            <p className="small">
              Nobody else is in {plan.alone.map((w) => w.name).join(', ')}, so {plan.alone.length === 1 ? 'it is' : 'they are'} deleted too.
            </p>
          )}
          <label>
            Type <b>{email}</b> to confirm
            <input required value={form.confirmEmail} onChange={(e) => setForm({ ...form, confirmEmail: e.target.value })} autoComplete="off" />
          </label>
          {hasPassword && (
            <label>
              Password
              <input required type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} autoComplete="current-password" />
            </label>
          )}
          {twoFactor && (
            <label>
              Code from your authenticator app
              <input required inputMode="numeric" value={form.code} onChange={(e) => setForm({ ...form, code: e.target.value })} autoComplete="one-time-code" />
            </label>
          )}
          {error && <p className="error">{error}</p>}
          <div className="row gap">
            <button className="btn danger" disabled={busy || form.confirmEmail.trim().toLowerCase() !== email.toLowerCase()}>
              Delete my account for good
            </button>
            <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function ProfileForm({ name: initial }: { name: string }) {
  const qc = useQueryClient();
  const [name, setName] = useState(initial);
  const [saved, setSaved] = useState(false);
  const { submit, error, busy } = useSubmit(async () => {
    await patch('/me', { name });
    await qc.invalidateQueries({ queryKey: keys.me });
    setSaved(true);
  });
  return (
    <form className="card-box" onSubmit={submit}>
      <h2>Name</h2>
      <div className="row gap">
        <input required value={name} onChange={(e) => (setName(e.target.value), setSaved(false))} />
        <button className="btn" disabled={busy}>
          Save
        </button>
        {saved && <span className="muted small">Saved</span>}
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
}

const EMAIL_CHOICES: [Exclude<keyof EmailPrefs, 'digest'>, string, string][] = [
  ['assigned', 'Assigned to me', 'When someone gives you a task'],
  ['mentioned', '@mentions', 'When someone mentions you in a comment or description'],
  ['commented', 'Comments on my tasks', 'Replies on tasks you follow'],
  ['status_changed', 'Status changes', 'When a task you follow moves'],
];

function EmailSettings({ on, prefs }: { on: boolean; prefs: EmailPrefs }) {
  const qc = useQueryClient();
  const save = (body: object) => patch('/me', body).then(() => qc.invalidateQueries({ queryKey: keys.me }));
  // The digest goes out at 8 AM where you are, so send the browser's time zone along.
  const setPref = (key: keyof EmailPrefs, value: boolean) =>
    save({ emailPrefs: { [key]: value }, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone });
  return (
    <div className="card-box">
      <h2>Email notifications</h2>
      <p className="muted small">Your Inbox always gets everything. Choose what also comes by email.</p>
      <label className="row gap small">
        <input type="checkbox" checked={on} onChange={(e) => save({ notifyByEmail: e.target.checked })} />
        Send me notification emails
      </label>
      <ul className="pref-list" aria-disabled={!on}>
        {EMAIL_CHOICES.map(([key, label, hint]) => (
          <li key={key}>
            <label className="row gap small">
              <input type="checkbox" disabled={!on} checked={prefs[key]} onChange={(e) => setPref(key, e.target.checked)} />
              <span>
                {label}
                <span className="muted block">{hint}</span>
              </span>
            </label>
          </li>
        ))}
        <li>
          <label className="row gap small">
            <input type="checkbox" disabled={!on} checked={prefs.digest} onChange={(e) => setPref('digest', e.target.checked)} />
            <span>
              Daily digest
              <span className="muted block">One email at 8 AM instead of one per event</span>
            </span>
          </label>
        </li>
      </ul>
    </div>
  );
}

function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ currentPassword: '', newPassword: '' });
  const [saved, setSaved] = useState(false);
  const { submit, error, busy } = useSubmit(async () => {
    await post('/me/password', hasPassword ? form : { newPassword: form.newPassword });
    setForm({ currentPassword: '', newPassword: '' });
    setSaved(true);
    await qc.invalidateQueries({ queryKey: keys.me });
  });
  return (
    <form className="card-box" onSubmit={submit}>
      <h2>Password</h2>
      <p className="muted small">
        {hasPassword ? 'Changing it signs out your other devices.' : 'You sign in with Google. Set a password to also sign in with your email.'}
      </p>
      <div className="row gap wrap">
        {hasPassword && (
          <input
            type="password"
            required
            placeholder="Current password"
            autoComplete="current-password"
            value={form.currentPassword}
            onChange={(e) => setForm({ ...form, currentPassword: e.target.value })}
          />
        )}
        <input
          type="password"
          required
          minLength={8}
          placeholder="New password (8+ characters)"
          autoComplete="new-password"
          value={form.newPassword}
          onChange={(e) => setForm({ ...form, newPassword: e.target.value })}
        />
        <button className="btn" disabled={busy}>
          {hasPassword ? 'Change password' : 'Set password'}
        </button>
      </div>
      {saved && <p className="muted small">Password changed.</p>}
      {error && <p className="error">{error}</p>}
    </form>
  );
}

function RecoveryCodes({ codes }: { codes: string[] }) {
  return (
    <div className="recovery">
      <p>
        <b>Save these recovery codes</b> somewhere safe, like a password manager. Each works once if you lose your phone. They
        won't be shown again.
      </p>
      <pre className="mono">{codes.join('\n')}</pre>
      <button type="button" className="btn small" onClick={() => navigator.clipboard.writeText(codes.join('\n'))}>
        Copy codes
      </button>
    </div>
  );
}

function TwoFactor({ enabled, left, hasPassword }: { enabled: boolean; left: number; hasPassword: boolean }) {
  const qc = useQueryClient();
  const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [codes, setCodes] = useState<string[] | null>(null);
  const refresh = () => qc.invalidateQueries({ queryKey: keys.me });

  const start = useSubmit(async () => {
    const r = await post<{ secret: string; otpauthUri: string }>('/me/2fa/setup');
    const { default: QRCode } = await import('qrcode');
    setSetup({ secret: r.secret, qr: await QRCode.toDataURL(r.otpauthUri, { margin: 1, width: 180 }) });
  });
  const enable = useSubmit(async () => {
    const r = await post<{ recoveryCodes: string[] }>('/me/2fa/enable', { code });
    setCodes(r.recoveryCodes);
    setSetup(null);
    setCode('');
    await refresh();
  });
  const regenerate = useSubmit(async () => {
    const r = await post<{ recoveryCodes: string[] }>('/me/2fa/recovery-codes', { code });
    setCodes(r.recoveryCodes);
    setCode('');
    await refresh();
  });
  const disable = useSubmit(async () => {
    await post('/me/2fa/disable', { password, code });
    setPassword('');
    setCode('');
    setCodes(null);
    await refresh();
  });

  return (
    <div className="card-box">
      <h2>Two-factor authentication</h2>
      {codes && <RecoveryCodes codes={codes} />}
      {!enabled && !setup && (
        <>
          <p className="muted small">
            Ask for a code from an authenticator app (1Password, Google Authenticator, Authy…) each time you sign in.
          </p>
          <div>
            <button className="btn primary" disabled={start.busy} onClick={() => start.submit()}>
              Turn on two-factor
            </button>
          </div>
          {start.error && <p className="error">{start.error}</p>}
        </>
      )}
      {!enabled && setup && (
        <form className="col gap" onSubmit={enable.submit}>
          <p className="small">1. Scan this with your authenticator app, or type the key in by hand.</p>
          <img src={setup.qr} alt="QR code for your authenticator app" width={180} height={180} />
          <code className="mono small">{setup.secret}</code>
          <p className="small">2. Enter the 6-digit code it shows.</p>
          <div className="row gap">
            <input
              required
              autoComplete="one-time-code"
              inputMode="numeric"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
            />
            <button className="btn primary" disabled={enable.busy}>
              Turn on
            </button>
            <button type="button" className="btn ghost" onClick={() => setSetup(null)}>
              Cancel
            </button>
          </div>
          {enable.error && <p className="error">{enable.error}</p>}
        </form>
      )}
      {enabled && (
        <>
          <p className="small">
            On. {left} recovery code{left === 1 ? '' : 's'} left.
          </p>
          <div className="row gap wrap">
            <input
              autoComplete="one-time-code"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code from your app"
            />
            <button className="btn" disabled={regenerate.busy || !code} onClick={() => regenerate.submit()}>
              New recovery codes
            </button>
          </div>
          {regenerate.error && <p className="error">{regenerate.error}</p>}
          <form className="row gap wrap" onSubmit={disable.submit}>
            {hasPassword && (
              <input
                type="password"
                required
                placeholder="Your password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            )}
            <button className="btn danger" disabled={disable.busy || !code}>
              Turn off two-factor
            </button>
          </form>
          {disable.error && <p className="error">{disable.error}</p>}
        </>
      )}
    </div>
  );
}
