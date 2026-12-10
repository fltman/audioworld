import { Router } from 'express';
import type { AccountInfo, ApiKeyProvider, Credentials } from '@audioworld/shared';
import { usernameProblem } from '@audioworld/shared';
import { pool } from '../db/pool';
import { deleteKey, keyStatus, PROVIDERS, saveKey } from '../lib/apiKeys';
import { secretsEnabled } from '../lib/secrets';
import { quotaBytes, usedBytes } from '../lib/storage';
import { consumeInvite } from '../models/invite';
import { consumeToken, issueToken } from '../models/emailToken';
import { mailConfigured, sendMail } from '../lib/mail';
import { deleteAccount, isLastAdmin } from '../lib/accounts';
import { ADMIN_URL } from '../env';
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
    const hash = await hashPassword(password);
    const client = await pool.connect();
    let user;
    try {
      await client.query('BEGIN');
      // The invite first: whether an email or username is taken is only told to someone holding
      // a valid code (a failed sign-up rolls the use back), so the form can't probe for accounts.
      if (!(await consumeInvite(client, code))) {
        throw new ValidationError('That invite code is not valid (used up, expired or mistyped)');
      }
      if (await Users.findByEmailWithHash(email)) {
        throw new ValidationError('An account with that email already exists');
      }
      if ((await Users.usernameInUse(username)) || (await Users.clashesWithLegacySlug(username))) {
        throw Users.usernameTaken();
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
    void sendVerification(user.id, user.email, user.username).catch((e) =>
      console.error('[mail] verification not sent:', e instanceof Error ? e.message : e)
    );
    res.status(201).json({ success: true, data: { token: signToken(user), user } });
  })
);

/** Email a fresh "confirm your address" link. */
async function sendVerification(userId: string, email: string, username: string | null): Promise<boolean> {
  const token = await issueToken(userId, 'verify');
  return sendMail({
    to: email,
    subject: 'Confirm your email for AudioWorld',
    text: [
      `Hi${username ? ` ${username}` : ''},`,
      '',
      'Confirm your email address to be able to publish walks on AudioWorld:',
      `${ADMIN_URL}/?verify=${token}`,
      '',
      'The link works for 3 days. If you did not create an account, ignore this email.',
    ].join('\n'),
  });
}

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
  return {
    user,
    keys,
    keysEnabled: secretsEnabled(),
    storage: { usedBytes: used, quotaBytes: quota },
    mailEnabled: mailConfigured(),
  };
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
    if ((await Users.usernameInUse(username, req.user!.id)) || (await Users.clashesWithLegacySlug(username))) {
      throw Users.usernameTaken();
    }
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

// Confirm an email address from the link in the verification mail.
authRouter.post(
  '/verify',
  authLimiter,
  asyncHandler(async (req, res) => {
    const userId = await consumeToken(String((req.body as { token?: unknown })?.token ?? ''), 'verify');
    if (!userId) throw new ValidationError('That confirmation link has expired or was already used.');
    const user = await Users.markEmailVerified(userId);
    res.json({ success: true, data: user });
  })
);

// Send the confirmation mail again (signed in).
authRouter.post(
  '/verify/resend',
  requireAuth,
  authLimiter,
  asyncHandler(async (req: AuthedRequest, res) => {
    const user = await Users.findById(req.user!.id);
    if (!user) return void res.status(401).json({ success: false, error: 'Account not found' });
    if (user.emailVerified) return void res.json({ success: true, data: { sent: false, verified: true } });
    const sent = await sendVerification(user.id, user.email, user.username);
    res.json({ success: true, data: { sent, verified: false } });
  })
);

// Ask for a password reset link. Always the same answer, so it can't be used to find out
// which emails have accounts.
const forgotLimiter = rateLimit({ windowMs: 60 * 60_000, max: 5 });
// Per address too, so one inbox can't be flooded with reset mails from many IPs. Keyed on
// the typed address whether or not it has an account, so a 429 reveals nothing.
const forgotPerEmail = rateLimit({
  windowMs: 60 * 60_000,
  max: 3,
  key: (req) => {
    const e = (req.body as { email?: unknown } | undefined)?.email;
    return `email:${typeof e === 'string' ? e.trim().toLowerCase() : ''}`;
  },
});
authRouter.post(
  '/forgot',
  forgotLimiter,
  forgotPerEmail,
  asyncHandler(async (req, res) => {
    const email = typeof (req.body as { email?: unknown })?.email === 'string' ? (req.body as { email: string }).email.trim() : '';
    if (!email.includes('@')) throw new ValidationError('A valid email is required');
    const row = await Users.findByEmailWithHash(email);
    // Not awaited, so an existing account doesn't answer measurably slower than a missing one.
    if (row && !row.disabled_at) {
      void issueToken(row.id, 'reset').then((token) => sendMail({
        to: row.email,
        subject: 'Reset your AudioWorld password',
        text: [
          'Someone (hopefully you) asked to reset the password for your AudioWorld account.',
          '',
          'Choose a new password here:',
          `${ADMIN_URL}/?reset=${token}`,
          '',
          'The link works for one hour. If you did not ask for this, ignore this email — your password stays the same.',
        ].join('\n'),
      })).catch((e) => console.error('[mail] reset not sent:', e instanceof Error ? e.message : e));
    }
    res.json({
      success: true,
      data: { message: 'If that email has an account, a reset link is on its way. Check your inbox (and spam).' },
    });
  })
);

// Set a new password from a reset link; signs in, and signs out every other session.
authRouter.post(
  '/reset',
  authLimiter,
  asyncHandler(async (req, res) => {
    const b = (req.body ?? {}) as { token?: unknown; password?: unknown };
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < MIN_PASSWORD) throw new ValidationError(`Password must be at least ${MIN_PASSWORD} characters`);
    const userId = await consumeToken(String(b.token ?? ''), 'reset');
    if (!userId) throw new ValidationError('That reset link has expired or was already used. Ask for a new one.');
    const target = await Users.findById(userId);
    if (!target || target.disabledAt) throw new ValidationError('This account cannot be used.');
    const user = await Users.changePassword(userId, await hashPassword(password));
    if (!user) throw new ValidationError('This account cannot be used.');
    // Clicking the link proves the address too.
    const verified = (await Users.markEmailVerified(userId)) ?? user;
    forgetUser(userId);
    res.json({ success: true, data: { token: signToken(verified), user: verified } });
  })
);

// Change your password (signed in, knowing the current one). Other sessions are signed out.
authRouter.post(
  '/password',
  requireAuth,
  authLimiter,
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as { current?: unknown; next?: unknown };
    const next = typeof b.next === 'string' ? b.next : '';
    if (next.length < MIN_PASSWORD) throw new ValidationError(`Password must be at least ${MIN_PASSWORD} characters`);
    const row = await Users.findByEmailWithHash(req.user!.email);
    if (!row || row.id !== req.user!.id || !(await verifyPassword(String(b.current ?? ''), row.password_hash))) {
      throw new ValidationError('Your current password is not right');
    }
    const user = await Users.changePassword(row.id, await hashPassword(next));
    forgetUser(row.id);
    res.json({ success: true, data: { token: signToken(user!), user } });
  })
);

// Delete your own account and everything in it. Needs the password, as a deliberate step.
authRouter.delete(
  '/me',
  requireAuth,
  authLimiter,
  asyncHandler(async (req: AuthedRequest, res) => {
    const password = String((req.body as { password?: unknown })?.password ?? '');
    const row = await Users.findByEmailWithHash(req.user!.email);
    if (!row || row.id !== req.user!.id || !(await verifyPassword(password, row.password_hash))) {
      throw new ValidationError('Your password is not right');
    }
    if (await isLastAdmin(row.id)) throw new ValidationError('You are the only admin — make someone else admin first.');
    const result = await deleteAccount(row.id);
    res.json({ success: true, data: result });
  })
);
