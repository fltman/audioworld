import { useEffect, useState } from 'react';
import type { AccountInfo, ApiKeyProvider, ApiKeyStatus, User } from '@audioworld/shared';
import { usernameProblem } from '@audioworld/shared';
import { api, setToken } from '../api';
import ConfirmButton from './ConfirmButton';
import { clientBase } from './ShareCourse';

const PROVIDERS: Record<ApiKeyProvider, { name: string; what: string; where: string; url: string }> = {
  elevenlabs: {
    name: 'ElevenLabs',
    what: 'Voices, sound effects and voice design.',
    where: 'elevenlabs.io → Developers → API keys',
    url: 'https://elevenlabs.io/app/developers/api-keys',
  },
  openrouter: {
    name: 'OpenRouter',
    what: 'The assistant, AI narration, clip naming and cover images.',
    where: 'openrouter.ai → Keys',
    url: 'https://openrouter.ai/keys',
  },
};

const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** One provider's key: status, and a field to save / replace / remove your own. */
function KeyRow({
  status,
  enabled,
  onSaved,
}: {
  status: ApiKeyStatus;
  enabled: boolean;
  onSaved: (info: AccountInfo) => void;
}) {
  const p = PROVIDERS[status.provider];
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.saveApiKey(status.provider, value.trim()));
      setValue('');
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      onSaved(await api.deleteApiKey(status.provider));
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };

  const using =
    status.using === 'own'
      ? `Using your key (…${status.last4 ?? ''})`
      : status.using === 'house'
        ? 'Using the site’s key'
        : 'Off — add a key to use these features';

  return (
    <div className="account-key">
      <div className="account-key__head">
        <b>{p.name}</b>
        <span className={`account-key__state account-key__state--${status.using}`}>{using}</span>
      </div>
      <p className="muted account-key__what">
        {p.what} Get a key at{' '}
        <a href={p.url} target="_blank" rel="noreferrer">
          {p.where}
        </a>
        .
      </p>
      {enabled && (
        <div className="field-row">
          <input
            className="input"
            type="password"
            autoComplete="off"
            spellCheck={false}
            placeholder={status.own ? 'Paste a new key to replace yours' : `Paste your ${p.name} API key`}
            value={value}
            onChange={(e) => setValue(e.currentTarget.value)}
          />
          <button type="button" className="btn btn-accent small" disabled={busy || value.trim().length < 20} onClick={() => void save()}>
            Save
          </button>
          {status.own && (
            <button type="button" className="btn btn-ghost small" disabled={busy} onClick={() => void remove()}>
              Remove
            </button>
          )}
        </div>
      )}
      {error && <div className="error">{error}</div>}
    </div>
  );
}

/** Your account: username (your walks' address), your own AI keys, and your storage. */
/** Change your password (signs out your other sessions). */
function PasswordSection({ onUser }: { onUser: (u: User) => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api.changePassword(current, next);
      setToken(r.token);
      onUser(r.user);
      setCurrent('');
      setNext('');
      setDone(true);
    } catch (e) {
      setError(msg(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="section">
      <div className="section-title">Password</div>
      <div className="field-row">
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          placeholder="Current password"
          value={current}
          onChange={(e) => {
            setCurrent(e.currentTarget.value);
            setDone(false);
          }}
        />
        <input
          className="input"
          type="password"
          autoComplete="new-password"
          placeholder="New password (10+ characters)"
          value={next}
          onChange={(e) => {
            setNext(e.currentTarget.value);
            setDone(false);
          }}
        />
        <button
          type="button"
          className="btn btn-accent small"
          disabled={busy || !current || next.length < 10}
          onClick={() => void save()}
        >
          Change
        </button>
      </div>
      {done && <p className="muted">Password changed. You were signed out everywhere else.</p>}
      {error && <div className="error">{error}</div>}
    </section>
  );
}

/** Delete your account and everything in it, after typing your password. */
function DeleteSection({ isAdmin, onDeleted }: { isAdmin: boolean; onDeleted: () => void }) {
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const del = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(password);
      onDeleted();
    } catch (e) {
      setError(msg(e));
      setBusy(false);
    }
  };
  return (
    <section className="section">
      <div className="section-title">Delete account</div>
      <p className="muted">
        Deletes your account, all your walks (published ones disappear for listeners), your guides, scouting sets,
        API keys and the files you added. This cannot be undone.
        {isAdmin && ' If you are the only admin, make someone else admin first.'}
      </p>
      <div className="field-row">
        <input
          className="input"
          type="password"
          autoComplete="current-password"
          placeholder="Your password, to confirm"
          value={password}
          onChange={(e) => setPassword(e.currentTarget.value)}
        />
        <ConfirmButton className="btn btn-danger small" disabled={busy || !password} onConfirm={() => void del()}>
          Delete my account
        </ConfirmButton>
      </div>
      {error && <div className="error">{error}</div>}
    </section>
  );
}

export default function AccountPanel({ onUser, onDeleted }: { onUser: (u: User) => void; onDeleted: () => void }) {
  const [info, setInfo] = useState<AccountInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [savingName, setSavingName] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    api
      .account()
      .then((a) => {
        setInfo(a);
        setUsername(a.user.username ?? '');
      })
      .catch((e) => setError(msg(e)));
  }, []);

  if (error) return <section className="section"><div className="error">{error}</div></section>;
  if (!info) return <section className="section"><p className="muted">Loading…</p></section>;

  const host = clientBase().replace(/^https?:\/\//, '');
  const nameChanged = username !== (info.user.username ?? '');
  const problem = username ? usernameProblem(username) : 'Pick a username';

  const saveName = async () => {
    setSavingName(true);
    setNameError(null);
    try {
      const u = await api.setUsername(username);
      setInfo({ ...info, user: u });
      onUser(u);
    } catch (e) {
      setNameError(msg(e));
    } finally {
      setSavingName(false);
    }
  };

  const { usedBytes, quotaBytes } = info.storage;
  const pct = quotaBytes ? Math.min(100, Math.round((usedBytes / quotaBytes) * 100)) : 0;

  return (
    <div className="account-page">
      <section className="section">
        <div className="section-title">Your account</div>
        <p className="muted">
          {info.user.email}
          {info.user.emailVerified === false && ' · not confirmed yet'}
        </p>
        <label className="form-field">
          <span className="label">Username</span>
          <div className="field-row">
            <span className="muted">{host}/</span>
            <input
              className="input"
              value={username}
              spellCheck={false}
              onChange={(e) => {
                setUsername(e.currentTarget.value.toLowerCase().replace(/\s+/g, '-'));
                setNameError(null);
              }}
            />
            <button
              type="button"
              className="btn btn-accent small"
              disabled={!nameChanged || !!problem || savingName}
              onClick={() => void saveName()}
            >
              Save
            </button>
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            {nameChanged && problem
              ? problem
              : nameChanged
                ? 'Your walks move to the new address — links with your current username will stop working (nobody else can take it). Short links from before usernames keep working.'
                : `Your walks are shared at ${host}/${info.user.username ?? '…'}/<walk>.`}
          </span>
          {nameError && <div className="error">{nameError}</div>}
        </label>
      </section>

      <section className="section">
        <div className="section-title">API keys</div>
        <p className="muted">
          AI features run on your own accounts at ElevenLabs and OpenRouter, so their costs are yours. Keys are
          stored encrypted and never shown again — only their last four characters.
        </p>
        {!info.keysEnabled && (
          <div className="error">This server is not set up to store API keys yet. Ask the site admin.</div>
        )}
        {info.keys.map((k) => (
          <KeyRow key={k.provider} status={k} enabled={info.keysEnabled} onSaved={setInfo} />
        ))}
      </section>

      <section className="section">
        <div className="section-title">Storage</div>
        {quotaBytes == null ? (
          <p className="muted">{mb(usedBytes)} used · no limit</p>
        ) : (
          <>
            <div className="account-storage">
              <span className="account-storage__fill" style={{ width: `${pct}%` }} />
            </div>
            <p className="muted">
              {mb(usedBytes)} of {mb(quotaBytes)} used ({pct}%). Uploaded and generated clips and images count;
              delete what you no longer use in Sounds.
            </p>
          </>
        )}
      </section>

      <PasswordSection onUser={(u) => { setInfo({ ...info, user: u }); onUser(u); }} />
      <DeleteSection isAdmin={info.user.role === 'admin'} onDeleted={onDeleted} />
    </div>
  );
}
