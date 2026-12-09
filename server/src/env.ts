import dotenv from 'dotenv';
import { resolve } from 'node:path';

dotenv.config();

/** HTTP port the API listens on. */
export const PORT = Number(process.env.PORT ?? 3001);

/** Postgres connection string. */
export const DATABASE_URL =
  process.env.DATABASE_URL ??
  'postgres://audioworld:audioworld@localhost:5433/audioworld';

/** Absolute directory where uploaded/synthesized audio lives and is served from.
 *  `||` (not `??`) so an empty UPLOAD_DIR= doesn't resolve to cwd and expose it. */
export const UPLOAD_DIR = resolve(process.env.UPLOAD_DIR || './uploads');

/** Allowed CORS origin ('*' for any). */
export const CORS_ORIGIN = process.env.CORS_ORIGIN ?? '*';

/** ElevenLabs API key for in-admin sound-effect + TTS generation. Empty = feature off
 *  (the generate endpoints return 503). Kept server-side only — never sent to a client. */
export const ELEVENLABS_API_KEY = process.env.ELEVENLABS_API_KEY ?? '';

/** OpenRouter API key for the vision LLM that turns a captured POI's note + photos into
 *  narration. Empty = feature off (/api/interpret returns 503). Server-side only. */
export const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY ?? '';
/** Vision-capable model slug (OpenRouter). Overridable so the default can be swapped
 *  without a code change. Defaults to a cheap/fast Gemini vision model. */
export const OPENROUTER_VISION_MODEL =
  process.env.OPENROUTER_VISION_MODEL || 'google/gemini-3.6-flash';

/** Image model for generated cover images (OpenRouter slug; must output images). */
export const OPENROUTER_IMAGE_MODEL = process.env.OPENROUTER_IMAGE_MODEL || 'google/gemini-3-pro-image';

/** Model for the admin's AI assistant (OpenRouter slug; tool use required). */
export const OPENROUTER_CHAT_MODEL = process.env.OPENROUTER_CHAT_MODEL || 'anthropic/claude-opus-5.5';

const IS_PROD = process.env.NODE_ENV === 'production';
const DEV_SECRET = 'dev-insecure-secret-change-me';

/**
 * Secret for signing/verifying JWTs. In production it MUST be provided (and be a real
 * secret): the repo is public, so a hardcoded default would let anyone forge admin
 * tokens. We fail fast rather than silently booting on a world-readable default.
 */
function resolveJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (IS_PROD) {
    if (!secret || secret === DEV_SECRET || secret.length < 16) {
      throw new Error(
        '[env] JWT_SECRET must be set to a strong random value (>=16 chars) in production. ' +
          'Generate one with `openssl rand -base64 48` and set it in the environment.'
      );
    }
    return secret;
  }
  if (!secret) {
    console.warn('[env] JWT_SECRET not set — using an insecure dev default (dev only).');
    return DEV_SECRET;
  }
  return secret;
}

export const JWT_SECRET = resolveJwtSecret();

/**
 * Secret that encrypts authors' own AI keys at rest (any long random string; it is hashed to
 * a 256-bit key). Without it in production the server simply refuses to store keys — the
 * rest of the app runs. In dev a fixed key is used (never for real keys).
 */
export const API_KEYS_SECRET: string | null = (() => {
  const s = process.env.API_KEYS_SECRET ?? '';
  if (s.length >= 32) return s;
  if (IS_PROD) {
    if (s) console.warn('[env] API_KEYS_SECRET is too short (>=32 chars) — storing API keys is off.');
    return null;
  }
  return 'dev-only-api-keys-secret-never-use-for-real-keys';
})();

/** Storage each author may use for uploads and generated files, unless set per user (MB). */
export const DEFAULT_STORAGE_QUOTA_MB = Math.max(1, Number(process.env.DEFAULT_STORAGE_QUOTA_MB ?? 500) || 500);

/**
 * The public site (listener app) and the admin, for links in emails. Default from
 * CORS_ORIGIN in production (the admin lives under /admin there); local dev ports otherwise.
 */
const SITE_FROM_CORS = /^https?:\/\//.test(process.env.CORS_ORIGIN ?? '') ? process.env.CORS_ORIGIN! : '';
export const APP_URL = (process.env.APP_URL || SITE_FROM_CORS || 'http://localhost:5174').replace(/\/$/, '');
export const ADMIN_URL = (process.env.ADMIN_URL || (SITE_FROM_CORS ? `${SITE_FROM_CORS}/admin` : 'http://localhost:5175')).replace(/\/$/, '');

/**
 * Outgoing email over SMTP (any provider: Resend, Postmark, Brevo, …). Without SMTP_HOST
 * nothing is sent: in dev the message (with its link) is printed to the log instead.
 */
export const SMTP = {
  host: process.env.SMTP_HOST ?? '',
  port: Number(process.env.SMTP_PORT ?? 587) || 587,
  user: process.env.SMTP_USER ?? '',
  pass: process.env.SMTP_PASS ?? '',
  /** e.g. "AudioWorld <noreply@bjarby.com>" — must be a sender the provider has verified. */
  from: process.env.MAIL_FROM ?? 'AudioWorld <noreply@localhost>',
};
export const IS_PRODUCTION = IS_PROD;
