import { useState } from 'react';
import type { User } from '@audioworld/shared';
import { usernameFromEmail, usernameProblem } from '@audioworld/shared';
import { api, setToken } from '../api';
import { clientBase } from './ShareCourse';

export default function Login({ onAuthed }: { onAuthed: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>(() =>
    new URLSearchParams(window.location.search).get('invite') ? 'register' : 'login'
  );
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [username, setUsername] = useState('');
  const [usernameTouched, setUsernameTouched] = useState(false);
  // An invite link (…/admin/?invite=AW-XXXX-XXXX) opens straight on registration, code filled in.
  const [inviteCode, setInviteCode] = useState(() => new URLSearchParams(window.location.search).get('invite') ?? '');
  const [acceptTerms, setAcceptTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res =
        mode === 'login'
          ? await api.login(email, password)
          : await api.register({ email, password, username, inviteCode, acceptTerms });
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
        <h2>{mode === 'login' ? 'Sign in' : 'Create account'}</h2>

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
        <label className="form-field">
          <span className="label">Password</span>
          <input
            className="input"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            value={password}
            onChange={(e) => setPassword(e.currentTarget.value)}
            required
          />
        </label>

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

        <button
          type="submit"
          className="btn btn-accent"
          disabled={busy || (mode === 'register' && (!acceptTerms || !!usernameProblem(username)))}
        >
          {busy ? '…' : mode === 'login' ? 'Sign in' : 'Register'}
        </button>

        <button
          type="button"
          className="link-toggle"
          onClick={() => {
            setMode((m) => (m === 'login' ? 'register' : 'login'));
            setError(null);
          }}
        >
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
