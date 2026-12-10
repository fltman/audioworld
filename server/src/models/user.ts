import type { Role, User } from '@audioworld/shared';
import { isValidUsername, usernameFromEmail } from '@audioworld/shared';
import { pool } from '../db/pool';

export interface UserRow {
  id: string;
  email: string;
  password_hash: string;
  role: Role;
  username: string | null;
  house_keys: boolean;
  disabled_at: Date | null;
  terms_accepted_at: Date | null;
  storage_quota_mb: number | null;
  email_verified_at: Date | null;
  password_changed_at: Date | null;
  created_at: Date;
}

export function toUser(r: UserRow): User {
  return {
    id: r.id,
    email: r.email,
    role: r.role,
    username: r.username,
    createdAt: r.created_at.toISOString(),
    houseKeys: r.house_keys,
    disabledAt: r.disabled_at ? r.disabled_at.toISOString() : null,
    storageQuotaMb: r.storage_quota_mb,
    emailVerified: r.email_verified_at != null,
  };
}

/** When the password last changed (tokens issued before it are void), or null. */
export async function passwordChangedAt(id: string): Promise<Date | null> {
  const { rows } = await pool.query<{ password_changed_at: Date | null }>(
    'SELECT password_changed_at FROM users WHERE id = $1',
    [id]
  );
  return rows[0]?.password_changed_at ?? null;
}

/** Set a new password the user chose (reset or change): signs out every other session. */
export async function changePassword(id: string, hash: string): Promise<User | null> {
  const { rows } = await pool.query<UserRow>(
    'UPDATE users SET password_hash = $1, password_changed_at = now() WHERE id = $2 RETURNING *',
    [hash, id]
  );
  return rows[0] ? toUser(rows[0]) : null;
}

export async function markEmailVerified(id: string): Promise<User | null> {
  const { rows } = await pool.query<UserRow>(
    'UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1 RETURNING *',
    [id]
  );
  return rows[0] ? toUser(rows[0]) : null;
}

/** One-off: accounts from before verification existed count as verified. */
export async function verifyExistingAccounts(): Promise<number> {
  const { rowCount: first } = await pool.query(
    `INSERT INTO app_migrations (name) VALUES ('verify-existing-accounts') ON CONFLICT DO NOTHING`
  );
  if (!first) return 0;
  const { rowCount } = await pool.query('UPDATE users SET email_verified_at = created_at WHERE email_verified_at IS NULL');
  return rowCount ?? 0;
}

/** Whether a username would shadow an old site-wide walk address (`<site>/<slug>`). */
export async function clashesWithLegacySlug(username: string): Promise<boolean> {
  const { rows } = await pool.query('SELECT 1 FROM courses WHERE legacy_slug = $1', [username]);
  return rows.length > 0;
}

/** A username clash (unique index), surfaced as 409. */
export const usernameTaken = () =>
  Object.assign(new Error('That username is taken'), { status: 409 });

const isUsernameClash = (e: unknown): boolean =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === 'users_username_idx';

export async function createUser(
  email: string,
  passwordHash: string,
  role: Role = 'basic',
  username: string | null = null,
  termsAccepted = false,
  db: { query: typeof pool.query } = pool
): Promise<User> {
  try {
    const { rows } = await db.query<UserRow>(
      `INSERT INTO users (email, password_hash, role, username, terms_accepted_at)
       VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN now() END) RETURNING *`,
      [email.trim().toLowerCase(), passwordHash, role, username, termsAccepted]
    );
    return toUser(rows[0]!);
  } catch (e) {
    if (isUsernameClash(e)) throw usernameTaken();
    throw e;
  }
}

export async function usernameInUse(username: string, exceptId: string | null = null): Promise<boolean> {
  // Taken by someone, or given up by someone else (renamed/deleted): old links stay theirs.
  const { rows } = await pool.query(
    `SELECT 1 FROM users WHERE username = $1 AND id IS DISTINCT FROM $2
     UNION ALL
     SELECT 1 FROM retired_usernames WHERE username = $1 AND (user_id IS NULL OR user_id IS DISTINCT FROM $2)`,
    [username, exceptId]
  );
  return rows.length > 0;
}

export async function setUsername(id: string, username: string): Promise<User | null> {
  try {
    // Keep the old name reserved for this account (its shared links must not pass to someone
    // else); taking a name back un-retires it.
    const { rows } = await pool.query<UserRow>(
      `WITH old AS (SELECT username FROM users WHERE id = $2),
            keep AS (
              INSERT INTO retired_usernames (username, user_id)
              SELECT username, $2 FROM old WHERE username IS NOT NULL AND username <> $1
              ON CONFLICT (username) DO NOTHING
            ),
            back AS (DELETE FROM retired_usernames WHERE username = $1 AND user_id = $2)
       UPDATE users SET username = $1 WHERE id = $2 RETURNING *`,
      [username, id]
    );
    return rows[0] ? toUser(rows[0]) : null;
  } catch (e) {
    if (isUsernameClash(e)) throw usernameTaken();
    throw e;
  }
}

/** Admin settings for an account: suspension, house keys, storage cap. Omitted = unchanged. */
export async function updateAccount(
  id: string,
  patch: { disabled?: boolean; houseKeys?: boolean; storageQuotaMb?: number | null }
): Promise<User | null> {
  const { rows } = await pool.query<UserRow>(
    `UPDATE users SET
       disabled_at = CASE WHEN $2::boolean IS NULL THEN disabled_at
                          WHEN $2 THEN COALESCE(disabled_at, now()) ELSE NULL END,
       house_keys = COALESCE($3, house_keys),
       storage_quota_mb = CASE WHEN $4::boolean THEN $5::integer ELSE storage_quota_mb END
     WHERE id = $1 RETURNING *`,
    [
      id,
      patch.disabled ?? null,
      patch.houseKeys ?? null,
      patch.storageQuotaMb !== undefined,
      patch.storageQuotaMb ?? null,
    ]
  );
  return rows[0] ? toUser(rows[0]) : null;
}

/** Give every account without a username one derived from its email (run at boot). */
export async function ensureUsernames(): Promise<number> {
  const { rows } = await pool.query<{ id: string; email: string }>(
    'SELECT id, email FROM users WHERE username IS NULL ORDER BY created_at ASC'
  );
  for (const r of rows) {
    const base = usernameFromEmail(r.email);
    for (let n = 1; ; n++) {
      const candidate = n === 1 ? base : `${base.slice(0, 26).replace(/-+$/, '')}-${n}`;
      if (!isValidUsername(candidate) || (await usernameInUse(candidate)) || (await clashesWithLegacySlug(candidate))) {
        continue;
      }
      await pool.query('UPDATE users SET username = $1 WHERE id = $2', [candidate, r.id]);
      break;
    }
  }
  return rows.length;
}

export async function findByEmailWithHash(email: string): Promise<UserRow | null> {
  const { rows } = await pool.query<UserRow>(
    'SELECT * FROM users WHERE lower(email) = lower($1)',
    [email]
  );
  return rows[0] ?? null;
}

/** Replace a user's password hash (e.g. re-hashed at a higher cost after login). */
export async function setPasswordHash(id: string, hash: string): Promise<void> {
  await pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [hash, id]);
}

export async function findById(id: string): Promise<User | null> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users WHERE id = $1', [id]);
  return rows[0] ? toUser(rows[0]) : null;
}

export async function listUsers(): Promise<User[]> {
  const { rows } = await pool.query<UserRow>('SELECT * FROM users ORDER BY created_at ASC');
  return rows.map(toUser);
}

export async function setRole(id: string, role: Role): Promise<User | null> {
  const { rows } = await pool.query<UserRow>(
    'UPDATE users SET role = $1 WHERE id = $2 RETURNING *',
    [role, id]
  );
  return rows[0] ? toUser(rows[0]) : null;
}

/** Create the user if the email is free, else update its password + role (bootstrap admin). */
export async function upsertUser(
  email: string,
  passwordHash: string,
  role: Role
): Promise<User> {
  const { rows } = await pool.query<UserRow>(
    `INSERT INTO users (email, password_hash, role) VALUES ($1, $2, $3)
     ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role,
       password_changed_at = now(), disabled_at = NULL
     RETURNING *`,
    [email.trim().toLowerCase(), passwordHash, role]
  );
  return toUser(rows[0]!);
}
