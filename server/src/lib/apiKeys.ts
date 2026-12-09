import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Response } from 'express';
import type { ApiKeyProvider, ApiKeyStatus } from '@audioworld/shared';
import { ELEVENLABS_API_KEY, OPENROUTER_API_KEY } from '../env';
import { pool } from '../db/pool';
import { decryptSecret, encryptSecret, secretsEnabled } from './secrets';
import type { AuthedRequest, AuthUser } from './auth';

/**
 * Whose AI keys a request spends. Authors bring their own ElevenLabs / OpenRouter keys; the
 * site's own keys (from the environment) are only for admins and for accounts an admin has
 * allowed ("house keys"). Without either, that provider's features are off for the author.
 *
 * The keys for the current request live in AsyncLocalStorage, set by `withApiKeys` on the
 * AI routes, so the provider clients (eleven.ts, openrouter.ts, assistant.ts) just ask
 * `apiKey('elevenlabs')` — no key is threaded through every call, and none leaks across
 * requests.
 */
export const PROVIDERS: ApiKeyProvider[] = ['elevenlabs', 'openrouter'];

const PROVIDER_NAME: Record<ApiKeyProvider, string> = { elevenlabs: 'ElevenLabs', openrouter: 'OpenRouter' };

interface ResolvedKeys {
  key: Record<ApiKeyProvider, string>;
  using: Record<ApiKeyProvider, 'own' | 'house' | 'none'>;
}

const NONE: ResolvedKeys = { key: { elevenlabs: '', openrouter: '' }, using: { elevenlabs: 'none', openrouter: 'none' } };
const store = new AsyncLocalStorage<ResolvedKeys>();

const HOUSE: Record<ApiKeyProvider, string> = { elevenlabs: ELEVENLABS_API_KEY, openrouter: OPENROUTER_API_KEY };

/** The key the current request should use for `provider` ('' = none: the feature is off). */
export function apiKey(provider: ApiKeyProvider): string {
  return (store.getStore() ?? NONE).key[provider];
}

/** Whether the current request's key for `provider` is the author's own. */
export function usingOwnKey(provider: ApiKeyProvider): boolean {
  return (store.getStore() ?? NONE).using[provider] === 'own';
}

/** What to tell an author whose request has no key for `provider`. */
export function missingKeyMessage(provider: ApiKeyProvider): string {
  return `No ${PROVIDER_NAME[provider]} API key — add your own under Account → API keys.`;
}

/** What to tell an author whose OWN key the provider rejected. */
export function rejectedKeyMessage(provider: ApiKeyProvider): string {
  return `${PROVIDER_NAME[provider]} rejected your API key — check it under Account → API keys.`;
}

// Resolved keys per user, briefly cached (a burst of generation calls shouldn't each hit
// the database and decrypt). Dropped when the user changes a key or an admin their rights.
const TTL_MS = 30_000;
const cache = new Map<string, { at: number; keys: ResolvedKeys }>();

export function forgetKeys(userId: string): void {
  cache.delete(userId);
}

export async function resolveKeys(user: AuthUser | undefined): Promise<ResolvedKeys> {
  if (!user) return NONE;
  const hit = cache.get(user.id);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.keys;
  const [{ rows: own }, { rows: u }] = await Promise.all([
    pool.query<{ provider: ApiKeyProvider; secret: string }>(
      'SELECT provider, secret FROM user_api_keys WHERE user_id = $1',
      [user.id]
    ),
    pool.query<{ house_keys: boolean }>('SELECT house_keys FROM users WHERE id = $1', [user.id]),
  ]);
  const mayUseHouse = user.role === 'admin' || u[0]?.house_keys === true;
  const keys: ResolvedKeys = { key: { ...NONE.key }, using: { ...NONE.using } };
  for (const p of PROVIDERS) {
    const mine = own.find((r) => r.provider === p);
    const plain = mine ? decryptSecret(mine.secret) : null;
    if (plain) {
      keys.key[p] = plain;
      keys.using[p] = 'own';
    } else if (mayUseHouse && HOUSE[p]) {
      keys.key[p] = HOUSE[p];
      keys.using[p] = 'house';
    }
  }
  if (cache.size > 5000) cache.clear();
  cache.set(user.id, { at: Date.now(), keys });
  return keys;
}

/** Express middleware for the AI routes: run the rest of the request with the caller's keys. */
export function withApiKeys(req: AuthedRequest, _res: Response, next: NextFunction): void {
  resolveKeys(req.user)
    .then((keys) => store.run(keys, () => next()))
    .catch(next);
}

/** Run `fn` with a user's keys outside a request (e.g. a background job). */
export async function runWithKeys<T>(user: AuthUser, fn: () => Promise<T>): Promise<T> {
  const keys = await resolveKeys(user);
  return store.run(keys, fn);
}

/** An author's key status per provider, for their Account page. */
export async function keyStatus(user: AuthUser): Promise<ApiKeyStatus[]> {
  const { rows } = await pool.query<{ provider: ApiKeyProvider; last4: string }>(
    'SELECT provider, last4 FROM user_api_keys WHERE user_id = $1',
    [user.id]
  );
  forgetKeys(user.id);
  const resolved = await resolveKeys(user);
  return PROVIDERS.map((p) => {
    const mine = rows.find((r) => r.provider === p);
    return { provider: p, own: !!mine, last4: mine?.last4 ?? null, using: resolved.using[p] };
  });
}

/** Save (or replace) an author's own key for a provider. */
export async function saveKey(userId: string, provider: ApiKeyProvider, plain: string): Promise<void> {
  if (!secretsEnabled()) throw Object.assign(new Error('This server is not set up to store API keys.'), { status: 503 });
  await pool.query(
    `INSERT INTO user_api_keys (user_id, provider, secret, last4) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id, provider) DO UPDATE SET secret = EXCLUDED.secret, last4 = EXCLUDED.last4, updated_at = now()`,
    [userId, provider, encryptSecret(plain), plain.slice(-4)]
  );
  forgetKeys(userId);
}

export async function deleteKey(userId: string, provider: ApiKeyProvider): Promise<void> {
  await pool.query('DELETE FROM user_api_keys WHERE user_id = $1 AND provider = $2', [userId, provider]);
  forgetKeys(userId);
}
