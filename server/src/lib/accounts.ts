import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { UPLOAD_DIR } from '../env';
import { pool } from '../db/pool';
import { deleteMeta, isClipReferenced } from '../models/upload';
import { forgetKeys } from './apiKeys';
import { forgetUser } from './auth';

/**
 * Delete an account and what belongs to it (GDPR): its walks (with their points, chats and
 * reports), guides, scouting sets, API keys, counters and tokens — and the files it added,
 * except those another author's walk still plays (those stay, now ownerless/admin-only).
 * Returns how many files were removed and kept.
 */
export async function deleteAccount(userId: string): Promise<{ courses: number; filesRemoved: number; filesKept: number }> {
  const client = await pool.connect();
  let files: string[] = [];
  let courses = 0;
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ filename: string }>('SELECT filename FROM uploads WHERE owner_id = $1', [userId]);
    files = rows.map((r) => r.filename);
    // The username and any old `/<slug>` addresses stay retired, so nobody can take over links
    // and QR codes that pointed here.
    await client.query(
      `INSERT INTO retired_usernames (username)
       SELECT username FROM users WHERE id = $1 AND username IS NOT NULL
       UNION SELECT legacy_slug FROM courses WHERE owner_id = $1 AND legacy_slug IS NOT NULL
       ON CONFLICT (username) DO UPDATE SET user_id = NULL`,
      [userId]
    );
    courses = (await client.query('DELETE FROM courses WHERE owner_id = $1', [userId])).rowCount ?? 0;
    await client.query('DELETE FROM characters WHERE owner_id = $1', [userId]);
    await client.query('DELETE FROM scouts WHERE owner_id = $1', [userId]);
    // Keys, counters, chats and tokens cascade from the user row; uploads' owner goes NULL.
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
  forgetUser(userId);
  forgetKeys(userId);

  // Files after the rows are gone, so "still referenced" means by someone else.
  let filesRemoved = 0;
  let filesKept = 0;
  for (const f of files) {
    if (await isClipReferenced(`/uploads/${f}`)) {
      filesKept += 1;
      continue;
    }
    try {
      unlinkSync(join(UPLOAD_DIR, f));
    } catch {
      /* already gone */
    }
    await deleteMeta(f);
    filesRemoved += 1;
  }
  return { courses, filesRemoved, filesKept };
}

/** Whether `userId` is the only admin left (who must not delete or demote themselves away). */
export async function isLastAdmin(userId: string): Promise<boolean> {
  const { rows } = await pool.query<{ n: number; me: boolean }>(
    `SELECT count(*)::int AS n, bool_or(id = $1) AS me FROM users WHERE role = 'admin' AND disabled_at IS NULL`,
    [userId]
  );
  return rows[0]!.me === true && rows[0]!.n <= 1;
}
