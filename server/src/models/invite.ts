import { randomBytes } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { InviteCode } from '@audioworld/shared';
import { pool } from '../db/pool';

interface InviteRow {
  code: string;
  note: string | null;
  max_uses: number;
  uses: number;
  expires_at: Date | null;
  revoked_at: Date | null;
  created_at: Date;
}

const toInvite = (r: InviteRow): InviteCode => ({
  code: r.code,
  note: r.note,
  maxUses: r.max_uses,
  uses: r.uses,
  expiresAt: r.expires_at?.toISOString() ?? null,
  revokedAt: r.revoked_at?.toISOString() ?? null,
  createdAt: r.created_at.toISOString(),
});

/** A readable code, e.g. "AW-7K3Q-M9XD" (no 0/O/1/I to misread). */
function newCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = randomBytes(8);
  const chars = [...bytes].map((b) => alphabet[b % alphabet.length]).join('');
  return `AW-${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** Codes are typed by people: compare without case and stray spaces. */
export const normalizeCode = (code: string): string => code.trim().toUpperCase().replace(/\s+/g, '');

export async function createInvite(
  createdBy: string,
  opts: { note?: string | null; maxUses?: number; expiresInDays?: number | null }
): Promise<InviteCode> {
  const { rows } = await pool.query<InviteRow>(
    `INSERT INTO invite_codes (code, note, created_by, max_uses, expires_at)
     VALUES ($1, $2, $3, $4, CASE WHEN $5::integer IS NULL THEN NULL ELSE now() + make_interval(days => $5::integer) END)
     RETURNING *`,
    [newCode(), opts.note ?? null, createdBy, opts.maxUses ?? 1, opts.expiresInDays ?? null]
  );
  return toInvite(rows[0]!);
}

export async function listInvites(): Promise<InviteCode[]> {
  const { rows } = await pool.query<InviteRow>('SELECT * FROM invite_codes ORDER BY created_at DESC LIMIT 500');
  return rows.map(toInvite);
}

export async function revokeInvite(code: string): Promise<boolean> {
  const { rowCount } = await pool.query(
    'UPDATE invite_codes SET revoked_at = COALESCE(revoked_at, now()) WHERE code = $1',
    [normalizeCode(code)]
  );
  return (rowCount ?? 0) > 0;
}

/**
 * Use up one use of a code inside the registration transaction: true if it was valid
 * (exists, not revoked, not expired, uses left). Row-locked, so two sign-ups can't both
 * take the last use.
 */
export async function consumeInvite(client: PoolClient, code: string): Promise<boolean> {
  const { rowCount } = await client.query(
    `UPDATE invite_codes SET uses = uses + 1
     WHERE code = $1 AND revoked_at IS NULL AND uses < max_uses
       AND (expires_at IS NULL OR expires_at > now())`,
    [normalizeCode(code)]
  );
  return (rowCount ?? 0) > 0;
}
