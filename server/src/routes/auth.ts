import { Router } from 'express';
import type { AccountInfo, ApiKeyProvider, Credentials } from '@audioworld/shared';
import { usernameProblem } from '@audioworld/shared';
import { pool } from '../db/pool';
import { deleteKey, keyStatus, PROVIDERS, saveKey } from '../lib/apiKeys';
import { secretsEnabled } from '../lib/secrets';
import { quotaBytes, usedBytes } from '../lib/storage';
import { consumeInvite } from '../models/invite';
import { asyncHandler } from '../lib/http';
import { ValidationError } from '../lib/mapping';
import { rateLimit } from '../lib/rateLimit';
import {
  forgetUser,
  hashPassword,
  needsRehash,
  requireAuth,
  signToken,
  verifyPassword,
  type AuthedRequest,
} from '../lib/auth';
import * as Users from '../models/user';

export const authRouter = Router();

// Throttle the credential endpoints: caps online password guessing and the bcrypt CPU
// cost (and unbounded account creation) an attacker can force. Keyed on client IP.
const authLimiter = rateLimit({ windowMs: 60_000, max: 10 });

const MIN_PASSWORD = 10;

// Compared against when the email is unknown, so a login takes as long whether or not the
// account exists (no telling registered emails apart by response time).
const DUMMY_HASH = hashPassword('not-a-real-password-just-for-timing');

function readCreds(body: unknown, requireStrong: boolean): Credentials {
  const b = (body ?? {}) as Record<string, unknown>;
  // Normalize the email to lowercase so a case variant can't create a second account
  // or shadow login/admin-bootstrap (lookups are case-insensitive; writes must match).
  const email = typeof b.email === 'string' ? b.email.trim().toLowerCase() : '';
  const password = typeof b.password === 'string' ? b.password : '';
  if (!email || !email.includes('@')) throw new ValidationError('A valid email is required');
  if (!password) throw new ValidationError('A password is required');
  if (requireStrong && password.length < MIN_PASSWORD) {
    throw new ValidationError(`Password must be at least ${MIN_PASSWORD} characters`);
  }
  return { email, password };
}

/** A username from a form field, validated (lowercased; ValidationError says why not). */
function readUsername(v: unknown): string {
  const u = typeof v === 'string' ? v.trim().toLowerCase() : '';
  const problem = usernameProblem(u);
  if (problem) throw new ValidationError(`Username: ${problem}`);
  return u;
}

// Closed beta: an account needs an invite code (from an admin), a username — the walk's
// address is `<site>/<username>/<walk>` — and acceptance of the terms. Invited accounts
// can author (superuser) straight away.
authRouter.post(
  '/register',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = readCreds(req.body, true);
    const b = (req.body ?? {}) as Record<string, unknown>;
    const username = readUsername(b.username);
    const code = typeof b.inviteCode === 'string' ? b.inviteCode : '';
    if (!code.trim()) throw new ValidationError('An invite code is required');
    if (b.acceptTerms !== true) throw new ValidationError('Please accept the terms of use');
    if (await Users.findByEmailWithHash(email)) {
      throw new ValidationError('An account with that email already exists');
    }
    if (await Users.usernameInUse(username)) throw Users.usernameTaken();
    const hash = await hashPassword(password);
    const client = await pool.connect();
    let user;
    try {
      await client.query('BEGIN');
      if (!(await consumeInvite(client, code))) {
        throw new ValidationError('That invite code is not valid (used up, expired or mistyped)');
      }
      user = await Users.createUser(email, hash, 'superuser', username, true, client);
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      // Two sign-ups racing for the same email: the unique index catches the second.
      if ((e as { code?: string }).code === '23505' && (e as { constraint?: string }).constraint === 'users_email_key') {
        throw new ValidationError('An account with that email already exists');
      }
      throw e;
    } finally {
      client.release();
    }
    res.status(201).json({ success: true, data: { token: signToken(user), user } });
  })
);

authRouter.post(
  '/login',
  authLimiter,
  asyncHandler(async (req, res) => {
    const { email, password } = readCreds(req.body, false);
    const row = await Users.findByEmailWithHash(email);
    const ok = await verifyPassword(password, row ? row.password_hash : await DUMMY_HASH);
    if (!row || !ok) {
      res.status(401).json({ success: false, error: 'Invalid email or password' });
      return;
    }
    if (row.disabled_at) {
      res.status(403).json({ success: false, error: 'This account has been suspended. Contact the site admin.' });
      return;
    }
    // Older accounts were hashed at a lower cost: bring them up to date now we have the password.
    if (needsRehash(row.password_hash)) await Users.setPasswordHash(row.id, await hashPassword(password));
    const user = Users.toUser(row);
    res.json({ success: true, data: { token: signToken(user), user } });
  })
);

authRouter.get(
  '/me',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = await Users.findById(req.user!.id);
    if (!user) {
      res.status(401).json({ success: false, error: 'Account not found' });
      return;
    }
    res.json({ success: true, data: user });
  })
);

/** Everything the Account page shows: who you are, your API keys and your storage. */
async function accountInfo(req: AuthedRequest): Promise<AccountInfo | null> {
  const me = req.user!;
  const user = await Users.findById(me.id);
  if (!user) return null;
  const [keys, used, quota] = await Promise.all([keyStatus(me), usedBytes(me.id), quotaBytes(me)]);
  return { user, keys, keysEnabled: secretsEnabled(), storage: { usedBytes: used, quotaBytes: quota } };
}

authRouter.get(
  '/account',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = await accountInfo(req);
    if (!data) return void res.status(401).json({ success: false, error: 'Account not found' });
    res.json({ success: true, data });
  })
);

// Change your username. Your walks move to the new address (old `<username>/…` links stop working).
authRouter.patch(
  '/me',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as Record<string, unknown>;
    if (b.username === undefined) throw new ValidationError('Nothing to change');
    const username = readUsername(b.username);
    if (await Users.usernameInUse(username, req.user!.id)) throw Users.usernameTaken();
    const user = await Users.setUsername(req.user!.id, username);
    forgetUser(req.user!.id);
    res.json({ success: true, data: user });
  })
);

const readProvider = (v: string): ApiKeyProvider => {
  if (!(PROVIDERS as string[]).includes(v)) throw new ValidationError('Unknown provider');
  return v as ApiKeyProvider;
};

// Save your own key for a provider. It is encrypted at rest and never sent back.
authRouter.put(
  '/keys/:provider',
  requireAuth,
  authLimiter,
  asyncHandler(async (req: AuthedRequest, res) => {
    const provider = readProvider(req.params.provider);
    const key = typeof (req.body as { key?: unknown })?.key === 'string' ? (req.body as { key: string }).key.trim() : '';
    if (key.length < 20 || key.length > 300 || /\s/.test(key)) {
      throw new ValidationError('That does not look like an API key');
    }
    await saveKey(req.user!.id, provider, key);
    res.json({ success: true, data: await accountInfo(req) });
  })
);

authRouter.delete(
  '/keys/:provider',
  requireAuth,
  asyncHandler(async (req: AuthedRequest, res) => {
    await deleteKey(req.user!.id, readProvider(req.params.provider));
    res.json({ success: true, data: await accountInfo(req) });
  })
);
