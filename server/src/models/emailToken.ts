import { createHash, randomBytes } from 'node:crypto';
import { pool } from '../db/pool';

export type TokenPurpose = 'verify' | 'reset';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/** How long each kind of link works. */
const TTL_MINUTES: Record<TokenPurpose, number> = { verify: 60 * 24 * 3, reset: 60 };

/** A fresh one-time token for `userId` (earlier unused ones of the same purpose stop working). */
export async function issueToken(userId: string, purpose: TokenPurpose): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await pool.query('DELETE FROM email_tokens WHERE user_id = $1 AND purpose = $2', [userId, purpose]);
  await pool.query(
    `INSERT INTO email_tokens (token_hash, user_id, purpose, expires_at)
     VALUES ($1, $2, $3, now() + make_interval(mins => $4))`,
    [hash(token), userId, purpose, TTL_MINUTES[purpose]]
  );
  // Housekeeping: drop long-dead tokens now and then.
  if (Math.random() < 0.05) void pool.query("DELETE FROM email_tokens WHERE expires_at < now() - interval '7 days'").catch(() => {});
  return token;
}

/** Use up a token: the user id if it was valid (right purpose, unused, not expired), else null. */
export async function consumeToken(token: string, purpose: TokenPurpose): Promise<string | null> {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const { rows } = await pool.query<{ user_id: string }>(
    `UPDATE email_tokens SET used_at = now()
     WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now()
     RETURNING user_id`,
    [hash(token), purpose]
  );
  return rows[0]?.user_id ?? null;
}
