import type { NextFunction, Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { Role, User } from '@audioworld/shared';
import { JWT_SECRET } from '../env';
import { findById } from '../models/user';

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

function readToken(req: Request): AuthUser | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  try {
    const p = jwt.verify(header.slice(7), JWT_SECRET) as {
      sub: string;
      email: string;
      role: Role;
    };
    return { id: p.sub, email: p.email, role: p.role };
  } catch {
    return null;
  }
}

// The token only proves who you are; your role is read from the database (briefly cached),
// so a demoted or removed account loses its rights at once, not when its token expires.
const USER_TTL_MS = 30_000;
const userCache = new Map<string, { user: AuthUser | null; at: number }>();

/** Drop a user from the role cache (after a role change). */
export function forgetUser(id: string): void {
  userCache.delete(id);
}

async function currentUser(id: string): Promise<AuthUser | null> {
  const hit = userCache.get(id);
  if (hit && Date.now() - hit.at < USER_TTL_MS) return hit.user;
  const u = await findById(id);
  // A suspended account is treated as signed out everywhere (within the cache window).
  const user = u && !u.disabledAt ? { id: u.id, email: u.email, role: u.role } : null;
  if (userCache.size > 5000) userCache.clear();
  userCache.set(id, { user, at: Date.now() });
  return user;
}

/** Attach req.user if a valid token for an existing account is present. Never rejects
 *  (reads stay public). */
export function attachUser(req: AuthedRequest, _res: Response, next: NextFunction): void {
  const t = readToken(req);
  if (!t) return next();
  currentUser(t.id)
    .then((u) => {
      if (u) req.user = u;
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
