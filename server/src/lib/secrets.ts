import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { API_KEYS_SECRET } from '../env';

/**
 * Symmetric encryption for secrets stored in the database (authors' own AI keys):
 * AES-256-GCM with a random IV per value, key derived from API_KEYS_SECRET. Stored as
 * `v1.<iv>.<tag>.<ciphertext>` (base64url). Tampering or a wrong secret fails to decrypt.
 */
const key = API_KEYS_SECRET ? createHash('sha256').update(API_KEYS_SECRET).digest() : null;

/** Whether this server can store secrets (its encryption secret is configured). */
export function secretsEnabled(): boolean {
  return key !== null;
}

export function encryptSecret(plain: string): string {
  if (!key) throw new Error('Secret storage is not configured');
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ['v1', iv.toString('base64url'), tag.toString('base64url'), ct.toString('base64url')].join('.');
}

/** The plaintext, or null if it can't be decrypted (wrong/rotated secret, corrupt value). */
export function decryptSecret(stored: string): string | null {
  if (!key) return null;
  const [v, iv, tag, ct] = stored.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) return null;
  try {
    const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}
