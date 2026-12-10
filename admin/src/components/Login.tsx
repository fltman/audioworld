import { useState } from 'react';
import type { User } from '@audioworld/shared';
import { usernameFromEmail, usernameProblem } from '@audioworld/shared';
import { api, setToken } from '../api';
import { clientBase } from './ShareCourse';

type Mode = 'login' | 'register' | 'forgot' | 'reset';

/** Drop one query parameter from the address bar (a used one-time link). */
export function dropParam(name: string): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has(name)) return;
  url.searchParams.delete(name);
  window.history.replaceState(null, '', url.pathname + url.search + url.hash);
}

export default function Login({ onAuthed, notice }: { onAuthed: (user: User) => void; notice?: string | null }) {
  const params = new URLSearchParams(window.location.search);
  // A reset link (…/admin/?reset=<token>) opens on "choose a new password".
  const [resetToken] = useState(() => params.get('reset'));
  const [mode, setMode] = useState<Mode>(() => (resetToken ? 'reset' : params.get('invite') ? 'register' : 'login'));
  const [info, setInfo] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  // An invite link (…/admin/?invite=AW-XXXX-XXXX) opens straight on registration, code filled in.
  const [inviteCode, setInviteCode] = useState(() => new URLSearchParams(window.location.search).get('invite') ?? '');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const go = (m: Mode) => {
    if (mode === 'reset') dropParam('reset');
    setMode(m);
    setError(null);
    setInfo(null);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (mode === 'forgot') {
        const r = await api.forgotPassword(email);
        setInfo(r.message);
        setBusy(false);
        return;
      }
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : mode === 'reset'
            ? await api.resetPassword(resetToken ?? '', password)
            : await api.register({ email, password, username, inviteCode, acceptTerms });
      if (mode === 'reset') dropParam('reset');
      if (mode === 'register') dropParam('invite');
      setToken(res.token);
      onAuthed(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong');
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}>
          AudioWorld<span>Admin</span>
        </div>
        <h2>
          {mode === 'login'
            ? 'Sign in'
            : mode === 'register'
              ? 'Create account'
              : mode === 'forgot'
                ? 'Reset your password'
                : 'Choose a new password'}
        </h2>
        {notice && <div className="login-notice">{notice}</div>}
        {mode === 'forgot' && (
          <p className="muted" style={{ fontSize: 13 }}>
            Enter your email and we’ll send you a link to choose a new password.
          </p>
        )}

        {mode !== 'reset' && (
        <label className="form-field">
          <span className="label">Email</span>
          <input
            className="input"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => {
              const v = e.currentTarget.value;
              setEmail(v);
              // Suggest a username from the email until the author types their own.
              if (mode === 'register' && !usernameTouched) setUsername(v.includes('@') ? usernameFromEmail(v) : '');
            }}
            required
          />
        </label>
        )}
        {mode === 'register' && (
          <label className="form-field">
            <span className="label">Username</span>
            <input
              className="input"
              autoComplete="off"
              spellCheck={false}
              value={username}
              onChange={(e) => {
                setUsername(e.currentTarget.value.toLowerCase().replace(/\s+/g, '-'));
                setUsernameTouched(true);
              }}
              required
            />
            <span className="muted" style={{ fontSize: 12 }}>
              {username && usernameProblem(username)
                ? usernameProblem(username)
                : `Your walks: ${clientBase().replace(/^https?:\/\//, '')}/${username || 'username'}/…`}
            </span>
          </label>
        )}
        {mode !== 'forgot' && (
          <label className="form-field">
            <span className="label">{mode === 'reset' ? 'New password' : 'Password'}</span>
            <input
              className="input"
              type="password"
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
              minLength={mode === 'login' ? undefined : 10}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
              required
            />
          </label>
        )}

        {mode === 'register' && (
          <>
            <label className="form-field">
              <span className="label">Invite code</span>
              <input
                className="input"
                autoComplete="off"
                spellCheck={false}
                placeholder="AW-XXXX-XXXX"
                value={inviteCode}
                onChange={(e) => setInviteCode(e.currentTarget.value)}
                required
              />
            </label>
            <label className="check" style={{ fontSize: 13 }}>
              <input type="checkbox" checked={acceptTerms} onChange={(e) => setAcceptTerms(e.currentTarget.checked)} />
              I accept the{' '}
              <a href={`${clientBase()}/terms`} target="_blank" rel="noreferrer">
                terms of use
              </a>
            </label>
          </>
        )}

        {error && <div className="error">{error}</div>}
        {info && <div className="login-notice">{info}</div>}

        {!(mode === 'forgot' && info) && (
          <button
            type="submit"
            className="btn btn-accent"
            disabled={busy || (mode === 'register' && (!acceptTerms || !!usernameProblem(username)))}
          >
            {busy
              ? '…'
              : mode === 'login'
                ? 'Sign in'
                : mode === 'register'
                  ? 'Register'
                  : mode === 'forgot'
                    ? 'Send reset link'
                    : 'Save and sign in'}
          </button>
        )}

        {mode === 'login' && (
          <button type="button" className="link-toggle" onClick={() => go('forgot')}>
            Forgot your password?
          </button>
        )}
        <button type="button" className="link-toggle" onClick={() => go(mode === 'login' ? 'register' : 'login')}>
          {mode === 'login' ? 'Need an account? Register' : 'Have an account? Sign in'}
        </button>
        {mode === 'register' && (
          <p className="muted" style={{ fontSize: 12 }}>
            AudioWorld is in a closed beta: you need an invite code. AI features use your own
            ElevenLabs / OpenRouter keys, added under Account after signing up.
          </p>
        )}
      </form>
    </div>
  );
}
