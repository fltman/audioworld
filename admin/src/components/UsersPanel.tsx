import { useEffect, useMemo, useState } from 'react';
import type { CourseReport, InviteCode, Role, User } from '@audioworld/shared';
import { api } from '../api';
import HelpLink from './HelpLink';
import ConfirmButton from './ConfirmButton';
import { clientBase } from './ShareCourse';

const ROLES: Role[] = ['basic', 'superuser', 'admin'];
const ROLE_CLASS: Record<Role, string> = {
  admin: 'role--admin',
  superuser: 'role--super',
  basic: 'role--basic',
};

/** Initials from an email's local part (up to two letters). */
function initials(email: string): string {
  const name = email.split('@')[0] ?? email;
  const parts = name.split(/[.\-_+]/).filter(Boolean);
  return ((parts[0]?.[0] ?? name[0] ?? '?') + (parts[1]?.[0] ?? '')).toUpperCase();
}

/** A stable hue from the email, so each avatar has its own consistent colour. */
function hue(email: string): number {
  let h = 0;
  for (let i = 0; i < email.length; i++) h = (h * 31 + email.charCodeAt(i)) % 360;
  return h;
}

function joined(iso: string): string {
  // Deterministic YYYY-MM-DD (no locale/timezone surprises).
  return iso.slice(0, 10);
}

export default function UsersPanel({ me, onCoursesChanged }: { me: User; onCoursesChanged?: () => void }) {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');

  useEffect(() => {
    api
      .listUsers()
      .then(setUsers)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, []);

  const changeRole = async (id: string, role: Role) => {
    setError(null);
    try {
      const updated = await api.setUserRole(id, role);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const updateUser = async (id: string, patch: Parameters<typeof api.updateUser>[1]): Promise<boolean> => {
    setError(null);
    try {
      const updated = await api.updateUser(id, patch);
      setUsers((prev) => prev.map((u) => (u.id === updated.id ? updated : u)));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const deleteUser = async (id: string) => {
    setError(null);
    try {
      await api.deleteUser(id);
      setUsers((prev) => prev.filter((u) => u.id !== id));
      onCoursesChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  // Me first, then by role rank, then email.
  const sorted = useMemo(() => {
    const rank: Record<Role, number> = { admin: 0, superuser: 1, basic: 2 };
    return [...users].sort((a, b) => {
      if (a.id === me.id) return -1;
      if (b.id === me.id) return 1;
      return rank[a.role] - rank[b.role] || a.email.localeCompare(b.email);
    });
  }, [users, me.id]);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q
      ? sorted.filter((u) => u.email.toLowerCase().includes(q) || (u.username ?? '').includes(q))
      : sorted;
  }, [sorted, query]);

  const counts = useMemo(() => {
    const c: Record<Role, number> = { admin: 0, superuser: 0, basic: 0 };
    for (const u of users) c[u.role]++;
    return c;
  }, [users]);

  return (
    <section className="section users">
      <div className="users__head">
        <div className="section-title" style={{ margin: 0 }}>
          Team <span className="count-pill">{users.length}</span>
          <HelpLink to="anvandare" label="användare och roller" />
        </div>
        {users.length > 4 && (
          <input
            className="input users__search"
            placeholder="Search by email or username…"
            value={query}
            onChange={(e) => setQuery(e.currentTarget.value)}
          />
        )}
      </div>

      <div className="role-summary">
        <span className="role role--admin">{counts.admin} admin</span>
        <span className="role role--super">{counts.superuser} superuser</span>
        <span className="role role--basic">{counts.basic} basic</span>
      </div>

      {error && <div className="error">{error}</div>}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : (
        <div className="user-grid">
          {shown.map((u) => {
            const isMe = u.id === me.id;
            return (
              <article key={u.id} className={`user-card${isMe ? ' is-me' : ''}${u.disabledAt ? ' is-disabled' : ''}`}>
                <span
                  className="avatar"
                  style={{
                    background: `hsl(${hue(u.email)} 55% 30%)`,
                    color: `hsl(${hue(u.email)} 90% 85%)`,
                  }}
                >
                  {initials(u.email)}
                </span>
                <div className="user-card__body">
                  <div className="user-card__email" title={u.email}>
                    {u.email}
                    {isMe && <span className="user-card__you">you</span>}
                  </div>
                  <div className="user-card__meta">
                    {u.username ? `@${u.username} · ` : ''}Joined {joined(u.createdAt)}
                    {u.disabledAt && <span className="user-card__suspended"> · suspended</span>}
                  </div>
                  {u.role !== 'admin' && (
                    <div className="user-card__controls">
                      <label className="check" title="Let this account use the site's own ElevenLabs/OpenRouter keys when it has none of its own">
                        <input
                          type="checkbox"
                          checked={!!u.houseKeys}
                          onChange={(e) => void updateUser(u.id, { houseKeys: e.currentTarget.checked })}
                        />
                        Site AI keys
                      </label>
                      <label className="user-card__quota" title="Storage limit in MB (empty = the default)">
                        <input
                          className="input"
                          type="number"
                          min={1}
                          placeholder="default"
                          defaultValue={u.storageQuotaMb ?? ''}
                          onBlur={(e) => {
                            const input = e.currentTarget;
                            const current = u.storageQuotaMb ?? null;
                            const restore = () => {
                              input.value = current == null ? '' : String(current);
                            };
                            // A half-typed or invalid number reads as '' — don't treat it as "default".
                            if (input.validity.badInput) return restore();
                            const v = input.value.trim();
                            const next = v === '' ? null : Number(v);
                            if (next !== null && (!Number.isInteger(next) || next < 1)) return restore();
                            if (next !== current) void updateUser(u.id, { storageQuotaMb: next }).then((ok) => ok || restore());
                          }}
                        />
                        MB
                      </label>
                      {!isMe &&
                        (u.disabledAt ? (
                          <button type="button" className="btn btn-ghost small" onClick={() => void updateUser(u.id, { disabled: false })}>
                            Restore
                          </button>
                        ) : (
                          <ConfirmButton
                            confirmLabel="Yes, suspend"
                            title="Suspend: the account can't sign in and its walks are hidden from listeners"
                            onConfirm={() => void updateUser(u.id, { disabled: true })}
                          >
                            Suspend
                          </ConfirmButton>
                        ))}
                      {!isMe && (
                        <ConfirmButton
                          confirmLabel="Yes, delete everything"
                          title="Delete the account, its walks, guides and files. Cannot be undone."
                          onConfirm={() => void deleteUser(u.id)}
                        >
                          Delete
                        </ConfirmButton>
                      )}
                    </div>
                  )}
                </div>
                <select
                  className={`select role-select ${ROLE_CLASS[u.role]}`}
                  value={u.role}
                  disabled={isMe}
                  title={isMe ? 'You cannot change your own role' : 'Change role'}
                  onChange={(e) => void changeRole(u.id, e.currentTarget.value as Role)}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </article>
            );
          })}
        </div>
      )}

      <p className="users__legend muted">
        <b>superuser</b> owns &amp; manages their own courses · <b>admin</b> manages all courses +
        users · <b>basic</b> has no access yet. Suspending hides an author&apos;s walks from listeners.
      </p>

      <ReportsSection onCoursesChanged={onCoursesChanged} />
      <InvitesSection />
    </section>
  );
}

const REASON_LABEL: Record<CourseReport['reason'], string> = {
  dangerous: 'Unsafe route',
  offensive: 'Offensive',
  copyright: 'Copyright',
  privacy: 'Privacy',
  other: 'Other',
};

/** Listener reports about published walks: open them, unpublish, mark handled. */
function ReportsSection({ onCoursesChanged }: { onCoursesChanged?: () => void }) {
  const [reports, setReports] = useState<CourseReport[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () =>
    api
      .listReports()
      .then(setReports)
      .catch((e) => setError(e instanceof Error ? e.message : String(e)));
  useEffect(() => {
    void load();
  }, []);
  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const open = reports?.filter((r) => !r.resolvedAt).length ?? 0;
  return (
    <div className="invites">
      <div className="section-title">
        Reports{reports ? ` · ${open} open` : ''}
      </div>
      <p className="muted">Listeners can report a walk from its start screen. Admins also get an email.</p>
      {error && <div className="error">{error}</div>}
      {reports && reports.length === 0 && <p className="muted">No reports.</p>}
      <div className="reports">
        {reports?.map((r) => (
          <div key={r.id} className={`report-card${r.resolvedAt ? ' is-resolved' : ''}`}>
            <div className="report-card__head">
              <span>
                <span className="report-card__reason">{REASON_LABEL[r.reason]}</span>
                {' · '}
                {r.courseName ?? '(deleted walk)'}
                {r.ownerUsername && <span className="muted"> by {r.ownerUsername}</span>}
                {r.courseId && !r.coursePublished && <span className="muted"> · unpublished</span>}
              </span>
              <span className="muted">{r.createdAt.slice(0, 10)}</span>
            </div>
            {r.details && <p className="report-card__details">{r.details}</p>}
            {r.contact && <span className="muted">Reporter: {r.contact}</span>}
            {!r.resolvedAt && (
              <div className="report-card__actions">
                {r.coursePath && r.coursePublished && (
                  <a className="btn btn-ghost small" href={`${clientBase()}${r.coursePath}`} target="_blank" rel="noreferrer">
                    Open walk ↗
                  </a>
                )}
                {r.courseId && r.coursePublished && (
                  <ConfirmButton
                    confirmLabel="Yes, unpublish"
                    onConfirm={() =>
                      void act(async () => {
                        await api.unpublishCourse(r.courseId!);
                        onCoursesChanged?.();
                      })
                    }
                  >
                    Unpublish
                  </ConfirmButton>
                )}
                <button type="button" className="btn btn-ghost small" onClick={() => void act(() => api.resolveReport(r.id))}>
                  Mark handled
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Invite codes for the closed beta: create, copy (as a sign-up link), revoke. */
function InvitesSection() {
  const [invites, setInvites] = useState<InviteCode[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [maxUses, setMaxUses] = useState(1);
  const [days, setDays] = useState<number | ''>(30);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    api.listInvites().then(setInvites).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  const signupLink = (code: string) => `${window.location.origin}${window.location.pathname}?invite=${code}`;

  const create = async () => {
    setError(null);
    try {
      const inv = await api.createInvite({ note: note.trim() || undefined, maxUses, expiresInDays: days === '' ? null : days });
      setInvites((prev) => [inv, ...(prev ?? [])]);
      setNote('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const revoke = async (code: string) => {
    setError(null);
    try {
      await api.revokeInvite(code);
      setInvites((prev) => prev?.map((i) => (i.code === code ? { ...i, revokedAt: new Date().toISOString() } : i)) ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };
  const copy = async (code: string) => {
    try {
      await navigator.clipboard.writeText(signupLink(code));
      setCopied(code);
      window.setTimeout(() => setCopied(null), 1400);
    } catch {
      /* clipboard blocked — the code is on screen */
    }
  };

  const state = (i: InviteCode) =>
    i.revokedAt
      ? 'revoked'
      : i.uses >= i.maxUses
        ? 'used up'
        : i.expiresAt && new Date(i.expiresAt) < new Date()
          ? 'expired'
          : `${i.maxUses - i.uses} of ${i.maxUses} left`;

  return (
    <div className="invites">
      <div className="section-title">Invite codes</div>
      <p className="muted">
        Sign-up needs an invite code. Send the link — it opens registration with the code filled in. Invited
        accounts can author straight away, on their own AI keys.
      </p>
      <div className="field-row invites__new">
        <input className="input" placeholder="Who is it for? (note)" value={note} onChange={(e) => setNote(e.currentTarget.value)} />
        <label className="muted">
          uses{' '}
          <input
            className="input invites__num"
            type="number"
            min={1}
            max={1000}
            value={maxUses}
            onChange={(e) => setMaxUses(Math.max(1, Number(e.currentTarget.value) || 1))}
          />
        </label>
        <label className="muted">
          days{' '}
          <input
            className="input invites__num"
            type="number"
            min={1}
            max={365}
            placeholder="∞"
            value={days}
            onChange={(e) => setDays(e.currentTarget.value === '' ? '' : Math.max(1, Number(e.currentTarget.value) || 1))}
          />
        </label>
        <button type="button" className="btn btn-accent small" onClick={() => void create()}>
          + Create
        </button>
      </div>
      {error && <div className="error">{error}</div>}
      {invites && invites.length > 0 && (
        <ul className="invites__list">
          {invites.map((i) => {
            const live = !i.revokedAt && i.uses < i.maxUses && !(i.expiresAt && new Date(i.expiresAt) < new Date());
            return (
              <li key={i.code} className={`invites__item${live ? '' : ' is-dead'}`}>
                <code>{i.code}</code>
                <span className="muted">{i.note ?? ''}</span>
                <span className="muted">{state(i)}</span>
                {live && (
                  <>
                    <button type="button" className="btn btn-ghost small" onClick={() => void copy(i.code)}>
                      {copied === i.code ? 'Copied ✓' : 'Copy link'}
                    </button>
                    <ConfirmButton confirmLabel="Yes, revoke" onConfirm={() => void revoke(i.code)}>
                      Revoke
                    </ConfirmButton>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
