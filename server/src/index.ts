import { existsSync, mkdirSync, readdirSync } from 'node:fs';
import express from 'express';
import cors from 'cors';
import { CORS_ORIGIN, PORT, UPLOAD_DIR } from './env';
import { applySchema, pool } from './db/pool';
import * as Uploads from './models/upload';
import * as Courses from './models/course';
import * as Users from './models/user';
import { coursesRouter } from './routes/courses';
import { pointsRouter } from './routes/points';
import { scoutsRouter } from './routes/scouts';
import { charactersRouter } from './routes/characters';
import { generateRouter } from './routes/generate';
import { discoverRouter } from './routes/discover';
import { interpretRouter } from './routes/interpret';
import { enhanceRouter } from './routes/enhance';
import { uploadRouter } from './routes/upload';
import { assistantRouter } from './routes/assistant';
import { authRouter } from './routes/auth';
import { usersRouter } from './routes/users';
import { attachUser } from './lib/auth';
import { withApiKeys } from './lib/apiKeys';
import { errorHandler } from './lib/http';

async function main(): Promise<void> {
  if (!existsSync(UPLOAD_DIR)) mkdirSync(UPLOAD_DIR, { recursive: true });
  await applySchema();
  // Courses created before short addresses existed get one derived from their name.
  const slugged = await Courses.ensureSlugs();
  if (slugged) console.log(`Gave ${slugged} course(s) a short address`);
  // Accounts from before usernames get one from their email (they can change it).
  const verified = await Users.verifyExistingAccounts();
  if (verified) console.log(`Marked ${verified} existing account(s) as email-verified`);
  // The switch to `<username>/<slug>` addresses: keep old links working (runs once).
  const { frozen, adopted } = await Courses.freezeLegacySlugs();
  if (frozen || adopted) console.log(`Kept ${frozen} old course address(es); gave ${adopted} ownerless course(s) to the admin`);
  // After freezing, so a derived username can't shadow an old one-segment address.
  const named = await Users.ensureUsernames();
  if (named) console.log(`Gave ${named} account(s) a username`);
  // Files from before uploads had owners: hand each to the one author who uses it.
  const owned = await Uploads.backfillOwners(readdirSync(UPLOAD_DIR).filter((f) => !f.startsWith('.')));
  if (owned) console.log(`Gave ${owned} older file(s) an owner`);
  const hidden = await Uploads.backfillPrivate();
  if (hidden) console.log(`Hid ${hidden} scout voice memo(s) from the shared library`);

  const app = express();
  // Behind Caddy (one hop): trust it so req.ip is the real client IP, which the
  // rate limiters key on. Without this every client shares Caddy's IP → one bucket.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  // Baseline security headers on every API/asset response (the SPA HTML is served by
  // Caddy). nosniff in particular stops a served upload from being MIME-sniffed as HTML.
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    // HTTPS only from here on (Caddy terminates TLS; plain HTTP just redirects).
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    next();
  });
  app.use(cors({ origin: CORS_ORIGIN }));
  // The assistant carries whole conversations: a larger body limit, parsed before the default.
  app.use('/api/assistant', express.json({ limit: '2mb' }));
  // Courses carry long routes (up to 5,000 vertices) and zone polygons; Express's 100 kB
  // default rejects a big walk's save with a 413.
  app.use(express.json({ limit: '4mb' }));
  app.use(attachUser); // populates req.user from a Bearer token when present

  // Raw health check (not wrapped in the ApiResponse envelope).
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Server clock, for the client's time-sync handshake (global/shared points).
  app.get('/api/time', (_req, res) => {
    res.json({ now: Date.now() });
  });

  // Serve uploaded/synthesized audio: CORS-enabled, HTTP range requests supported.
  // Defense-in-depth against a malicious upload being rendered inline (the stored
  // extension is already forced to a safe audio type): force download semantics and a
  // locked-down CSP so even if the Content-Type were wrong the bytes can't run as a page.
  app.use(
    '/uploads',
    cors({ origin: CORS_ORIGIN }),
    express.static(UPLOAD_DIR, {
      acceptRanges: true,
      setHeaders: (res) => {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Disposition', 'attachment');
        res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
      },
    })
  );

  app.use('/api/auth', authRouter);
  app.use('/api/users', usersRouter);
  app.use('/api/courses', coursesRouter);
  app.use('/api/points', pointsRouter);
  app.use('/api/scouts', scoutsRouter);
  app.use('/api/characters', charactersRouter);
  app.use('/api/generate', withApiKeys, generateRouter);
  app.use('/api/discover', withApiKeys, discoverRouter);
  app.use('/api/interpret', withApiKeys, interpretRouter);
  app.use('/api/enhance', withApiKeys, enhanceRouter);
  app.use('/api/upload', uploadRouter);
  app.use('/api/assistant', withApiKeys, assistantRouter);

  app.use(errorHandler);

  const server = app.listen(PORT, () => {
    console.log(`AudioWorld server listening on http://localhost:${PORT}`);
    console.log(`  Health:  http://localhost:${PORT}/api/health`);
    console.log(`  API:     http://localhost:${PORT}/api/courses`);
    console.log(`  Uploads: http://localhost:${PORT}/uploads/`);
  });

  // Graceful stop (systemd restart sends SIGTERM): stop taking new connections, let requests
  // in flight — an AI generation, an assistant turn, an upload — finish for a while, then exit 0.
  let stopping = false;
  const stop = (signal: string) => {
    if (stopping) return;
    stopping = true;
    console.log(`${signal}: finishing requests in flight, then stopping`);
    server.close(() => {
      void pool.end().finally(() => process.exit(0));
    });
    server.closeIdleConnections();
    setTimeout(() => {
      console.warn('Requests still running after 25 s — stopping anyway');
      server.closeAllConnections();
      process.exit(0);
    }, 25_000).unref();
  };
  // A stray rejected promise (a best-effort mail, a fire-and-forget write) must not take
  // the whole server down for everyone: log it instead.
  process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
  process.on('SIGTERM', () => stop('SIGTERM'));
  process.on('SIGINT', () => stop('SIGINT'));
}

main().catch((err) => {
  console.error('Failed to start server', err);
  process.exit(1);
});
