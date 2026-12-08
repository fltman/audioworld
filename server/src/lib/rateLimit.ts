import type { Request, RequestHandler } from 'express';
import { pool } from '../db/pool';

interface RateOptions {
  /** Sliding window length in ms. */
  windowMs: number;
  /** Max requests allowed per key per window. */
  max: number;
  /** Optional key derivation from the request (defaults to client IP). Key on the
   *  authenticated user for per-account limits that a client can't dodge by rotating IPs. */
  key?: (req: Request) => string;
}

/**
 * A tiny in-memory, per-key rate limiter for a single-instance deployment. Keys on the
 * client IP by default — relies on `app.set('trust proxy', …)` so `req.ip` is the real
 * client behind Caddy, not the proxy. Returns 429 when the window budget is exceeded.
 */
export function rateLimit({ windowMs, max, key }: RateOptions): RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const now = Date.now();
    // Opportunistically prune expired entries so the map can't grow without bound.
    if (hits.size > 5000) {
      for (const [k, e] of hits) if (now > e.resetAt) hits.delete(k);
    }
    const id = key ? key(req) : (req.ip ?? 'unknown');
    const e = hits.get(id);
    if (!e || now > e.resetAt) {
      hits.set(id, { count: 1, resetAt: now + windowMs });
      next();
      return;
    }
    e.count += 1;
    if (e.count > max) {
      res.status(429).json({ success: false, error: 'Too many requests — please slow down.' });
      return;
    }
    next();
  };
}

/**
 * A per-user DAILY cap kept in Postgres, so a restart doesn't reset it (the in-memory
 * limiter above would). Counts calls per user, `bucket` and UTC day; returns 429 past
 * `max`. Mount after requireRole so `req.user` is set. Old rows are pruned now and then.
 */
export function dailyQuota(bucket: string, max: number): RequestHandler {
  return (req, res, next) => {
    const userId = (req as Request & { user?: { id: string } }).user?.id;
    if (!userId) {
      res.status(401).json({ success: false, error: 'Not signed in.' });
      return;
    }
    pool
      .query<{ count: number }>(
        `INSERT INTO usage_counters (user_id, bucket, day, count)
         VALUES ($1, $2, (now() AT TIME ZONE 'utc')::date, 1)
         ON CONFLICT (user_id, bucket, day) DO UPDATE SET count = usage_counters.count + 1
         RETURNING count`,
        [userId, bucket],
      )
      .then(({ rows }) => {
        if (Math.random() < 0.01) {
          void pool.query(`DELETE FROM usage_counters WHERE day < current_date - 30`).catch(() => {});
        }
        if (rows[0].count > max) {
          res.status(429).json({ success: false, error: 'Daily limit reached — try again tomorrow.' });
          return;
        }
        next();
      })
      .catch(next);
  };
}
