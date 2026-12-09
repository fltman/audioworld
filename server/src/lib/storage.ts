import { statSync } from 'node:fs';
import { join } from 'node:path';
import { DEFAULT_STORAGE_QUOTA_MB, UPLOAD_DIR } from '../env';
import { pool } from '../db/pool';
import type { AuthUser } from './auth';

/**
 * Per-author storage caps. Authors pay for their own AI, but their files live on this
 * server's disk and are served from it — so each account gets a cap (the site default or
 * one an admin set). Admins are unlimited. Usage is the size of the files they own.
 */
const MB = 1024 * 1024;

/** The account's cap in bytes, or null for unlimited. */
export async function quotaBytes(user: AuthUser): Promise<number | null> {
  if (user.role === 'admin') return null;
  const { rows } = await pool.query<{ storage_quota_mb: number | null }>(
    'SELECT storage_quota_mb FROM users WHERE id = $1',
    [user.id]
  );
  return (rows[0]?.storage_quota_mb ?? DEFAULT_STORAGE_QUOTA_MB) * MB;
}

/** Bytes on disk taken by the files `userId` owns. */
export async function usedBytes(userId: string): Promise<number> {
  const { rows } = await pool.query<{ filename: string }>('SELECT filename FROM uploads WHERE owner_id = $1', [
    userId,
  ]);
  let total = 0;
  for (const r of rows) {
    try {
      total += statSync(join(UPLOAD_DIR, r.filename)).size;
    } catch {
      /* metadata for a file that's gone */
    }
  }
  return total;
}

/** Thrown when a write would take an author past their cap (413, a clear message). */
export class StorageFullError extends Error {
  readonly status = 413;
  constructor(quota: number) {
    super(
      `Your storage is full (${Math.round(quota / MB)} MB). Delete clips you no longer use from the sound library, or ask an admin for more room.`
    );
  }
}

/** Throw StorageFullError if adding `extraBytes` would take `user` over their cap. */
export async function assertRoom(user: AuthUser, extraBytes: number): Promise<void> {
  const quota = await quotaBytes(user);
  if (quota == null) return;
  if ((await usedBytes(user.id)) + extraBytes > quota) throw new StorageFullError(quota);
}

/** assertRoom for a user known only by id (generated files saved on their behalf). */
export async function assertRoomById(userId: string, extraBytes: number): Promise<void> {
  const { rows } = await pool.query<{ id: string; email: string; role: AuthUser['role'] }>(
    'SELECT id, email, role FROM users WHERE id = $1',
    [userId]
  );
  if (rows[0]) await assertRoom(rows[0], extraBytes);
}
