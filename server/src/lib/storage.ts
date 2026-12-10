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

/** Bytes being written for each author right now (checked, not yet claimed): parallel
 *  uploads would otherwise each see the same usage and all squeeze past the cap. */
const pending = new Map<string, number>();
const NOOP = () => {};

/**
 * Reserve room for `extraBytes` or throw StorageFullError if it would take `user` over their
 * cap. Returns a release function: call it once the file is claimed (or given up).
 */
export async function assertRoom(user: AuthUser, extraBytes: number): Promise<() => void> {
  const quota = await quotaBytes(user);
  if (quota == null) return NOOP;
  // Reserve before awaiting, so a parallel request already counts this one.
  pending.set(user.id, (pending.get(user.id) ?? 0) + extraBytes);
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    const left = (pending.get(user.id) ?? 0) - extraBytes;
    if (left > 0) pending.set(user.id, left);
    else pending.delete(user.id);
  };
  try {
    if ((await usedBytes(user.id)) + (pending.get(user.id) ?? 0) > quota) throw new StorageFullError(quota);
  } catch (e) {
    release();
    throw e;
  }
  return release;
}

/** Throw StorageFullError if the author is already (nearly) at their cap: checked before
 *  paying an AI provider for a file that then couldn't be kept. */
export async function requireRoomById(userId: string): Promise<void> {
  (await assertRoomById(userId, 512 * 1024))();
}

/** assertRoom for a user known only by id (generated files saved on their behalf). */
export async function assertRoomById(userId: string, extraBytes: number): Promise<() => void> {
  const { rows } = await pool.query<{ id: string; email: string; role: AuthUser['role'] }>(
    'SELECT id, email, role FROM users WHERE id = $1',
    [userId]
  );
  return rows[0] ? assertRoom(rows[0], extraBytes) : NOOP;
}
