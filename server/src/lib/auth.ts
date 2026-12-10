import type { NextFunction, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Role, User } from '@audioworld/shared';
import { JWT_SECRET } from '../env';
import { pool } from '../db/pool';

export interface AuthUser {
  id: string;
  email: string;
  role: Role;
}

export interface AuthedRequest extends Request {
  user?: AuthUser;
}

export function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

const BCRYPT_COST = 12;

/** True if a stored hash was made at a lower cost than we use now (re-hash it on login). */
export function needsRehash(hash: string): boolean {
  try {
    return bcrypt.getRounds(hash) < BCRYPT_COST;
  } catch {
    return false;
  }
}

export function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function signToken(user: User): string {
  return jwt.sign({ sub: user.id, email: user.email, role: user.role }, JWT_SECRET, {
    expiresIn: '7d',
  });
}

function readToken(req: Request): (AuthUser & { iat: number }) | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  try {
    const p = jwt.verify(header.slice(7), JWT_SECRET) as {
      sub: string;
      email: string;
      role: Role;
      iat: number;
    };
    return { id: p.sub, email: p.email, role: p.role, iat: p.iat ?? 0 };
  } catch {
    return null;
  }
}

// The token only proves who you are; your role is read from the database (briefly cached),
// so a demoted or removed account loses its rights at once, not when its token expires.
const USER_TTL_MS = 30_000;
interface CachedUser {
  user: AuthUser;
  /** Tokens issued (iat, seconds) before this are void: the password changed since. */
  validFromSec: number;
}
const userCache = new Map<string, { user: CachedUser | null; at: number }>();

/** Drop a user from the role cache (after a role change). */
/** Bumped by forgetUser: a lookup that began before a change must not cache what it read. */
const userGeneration = new Map<string, number>();

export function forgetUser(id: string): void {
  userCache.delete(id);
  userGeneration.set(id, (userGeneration.get(id) ?? 0) + 1);
}

async function currentUser(id: string): Promise<CachedUser | null> {
  const hit = userCache.get(id);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.user;
  const generation = userGeneration.get(id) ?? 0;
  const { rows } = await pool.query<{
    id: string;
    email: string;
    role: Role;
    disabled_at: Date | null;
    password_changed_at: Date | null;
  }>('SELECT id, email, role, disabled_at, password_changed_at FROM users WHERE id = $1', [id]);
  const u = rows[0];
  // A suspended (or deleted) account is treated as signed out everywhere (within the cache window).
  const user: CachedUser | null =
    u && !u.disabled_at
      ? {
          user: { id: u.id, email: u.email, role: u.role },
          validFromSec: u.password_changed_at ? Math.floor(u.password_changed_at.getTime() / 1000) : 0,
        }
      : null;
  if (userCache.size > 5000) userCache.clear();
  if ((userGeneration.get(id) ?? 0) === generation) userCache.set(id, { user, at: Date.now() });
  return user;
}

/** Attach req.user if a valid token for an existing account is present. Never rejects
 *  (reads stay public). */
export function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const t = readToken(req);
  if (!t) return next();
  currentUser(t.id)
    .then((u) => {
      // A token from before the last password change (reset, or changed elsewhere) is void.
      if (u && t.iat >= u.validFromSec) req.user = u.user;
      next();
    })
    .catch(next);
}

const unauthorized = (res: Response) =>
  res.status(401).json({ success: false, error: 'Authentication required' });
const forbidden = (res: Response) => res.status(403).json({ success: false, error: 'Forbidden' });

/** Require any logged-in user. */
export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) return void unauthorized(res);
  next();
}

/** Require one of the given roles. */
export function requireRole(...roles: Role[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction): void => {
    if (!req.user) return void unauthorized(res);
    if (!roles.includes(req.user.role)) return void forbidden(res);
    next();
  };
}

/** Admins manage any course; superusers only their own. */
export function canManageCourse(
  user: AuthUser | undefined,
  ownerId: string | null | undefined
): boolean {
  if (!user) return false;
  if (user.role === 'admin') return true;
  return user.role === 'superuser' && ownerId != null && ownerId === user.id;
}
