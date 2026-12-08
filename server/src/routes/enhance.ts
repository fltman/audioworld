import { basename } from 'node:path';
import { Router } from 'express';
import { asyncHandler } from '../lib/http';
import { dailyQuota, rateLimit } from '../lib/rateLimit';
import { requireRole, type AuthedRequest } from '../lib/auth';
import { ownersOf, setMeta } from '../models/upload';
import {
  OpenRouterError,
  describeClip,
  enhancePersona,
  openrouterConfigured,
  writeNarration,
} from '../lib/openrouter';

export const enhanceRouter = Router();

// Authoring-only and rate-limited: each call spends real OpenRouter credits.
enhanceRouter.use(requireRole('superuser', 'admin'));
const byUser = (req: import('express').Request): string =>
  (req as AuthedRequest).user?.id ?? req.ip ?? 'anon';
enhanceRouter.use(rateLimit({ windowMs: 60_000, max: 20, key: byUser }));
const dailyPaidLimit = dailyQuota('enhance', 400);

enhanceRouter.post(
  '/persona',
  dailyPaidLimit,
  asyncHandler(async (req, res) => {
    if (!openrouterConfigured()) {
      throw new OpenRouterError('AI enhance is not configured (no OpenRouter API key).', 503);
    }
    const b = (req.body ?? {}) as { name?: unknown; persona?: unknown };
    const name = typeof b.name === 'string' ? b.name : '';
    const seed = typeof b.persona === 'string' ? b.persona : '';
    const persona = await enhancePersona({ name, seed });
    res.json({ success: true, data: { persona } });
  })
);

enhanceRouter.post(
  '/narration',
  dailyPaidLimit,
  asyncHandler(async (req, res) => {
    if (!openrouterConfigured()) {
      throw new OpenRouterError('AI narration is not configured (no OpenRouter API key).', 503);
    }
    const b = (req.body ?? {}) as { facts?: unknown; persona?: unknown; title?: unknown };
    const facts = typeof b.facts === 'string' ? b.facts : '';
    const persona = typeof b.persona === 'string' ? b.persona : '';
    const title = typeof b.title === 'string' ? b.title : '';
    const narration = await writeNarration({ facts, persona, title });
    res.json({ success: true, data: { narration } });
  })
);

enhanceRouter.post(
  '/clip',
  dailyPaidLimit,
  asyncHandler(async (req, res) => {
    if (!openrouterConfigured()) {
      throw new OpenRouterError('AI enhance is not configured (no OpenRouter API key).', 503);
    }
    const url = (req.body as { url?: unknown })?.url;
    if (typeof url !== 'string') throw new OpenRouterError('A clip "url" is required', 400);
    // The AI's name + classification is saved onto the clip, so only someone who may rename
    // it (its owner, or an admin) may ask — checked before spending any credits.
    const filename = url.replace(/^\/uploads\//, '');
    const user = (req as AuthedRequest).user;
    const owner = (await ownersOf([filename])).get(filename) ?? null;
    const mine = user?.role === 'admin' || (owner != null && owner === user?.id);
    if (!mine) throw new OpenRouterError('Only the person who added this clip (or an admin) can rename it.', 403);
    const { description, kind } = await describeClip(url);
    if (basename(filename) === filename) await setMeta(filename, description, kind);
    res.json({ success: true, data: { description, kind } });
  })
);

enhanceRouter.use(
  (
    err: unknown,
    _req: import('express').Request,
    res: import('express').Response,
    next: import('express').NextFunction
  ) => {
    if (err instanceof OpenRouterError) {
      res.status(err.status).json({ success: false, error: err.message });
      return;
    }
    next(err);
  }
);
