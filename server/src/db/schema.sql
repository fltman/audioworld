-- AudioWorld schema. Idempotent: safe to run on every boot.
-- gen_random_uuid() is built into Postgres 13+ core; no extension needed.

CREATE TABLE IF NOT EXISTS users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  role          text NOT NULL DEFAULT 'basic' CHECK (role IN ('basic','superuser','admin')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS courses (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  description text,
  owner_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS audio_points (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id         uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  name              text NOT NULL,
  type              text NOT NULL CHECK (type IN ('static','static_circling','path','follow_user','path_triggered')),
  audio_kind        text NOT NULL CHECK (audio_kind IN ('url','upload')),
  audio_url         text NOT NULL,
  audio_title       text,
  audio_description text,
  audio_tags        text[],
  volume            double precision NOT NULL DEFAULT 1 CHECK (volume >= 0 AND volume <= 1),
  playback          jsonb NOT NULL DEFAULT '{"loop":true,"stopAfter":false,"reload":false}',
  config            jsonb NOT NULL DEFAULT '{}',
  sync              text NOT NULL DEFAULT 'individual' CHECK (sync IN ('individual','global')),
  start_at          timestamptz,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now()
);

-- Sound-library metadata, keyed by on-disk filename. Files remain the source of
-- truth for existence; this table only carries an author-set description.
CREATE TABLE IF NOT EXISTS uploads (
  filename    text PRIMARY KEY,
  description text,
  kind        text,  -- 'sfx' | 'voice' | null (unknown/other)
  created_at  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE uploads ADD COLUMN IF NOT EXISTS kind text;
-- Who added a file (upload, generation, import). Only they — or an admin — may rename,
-- replace or delete it. NULL = from before ownership was recorded: admins only.
ALTER TABLE uploads ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE SET NULL;
-- Private files (scout voice memos) are listed only to their owner and admins, never in
-- the shared sound library or the assistant's library search.
ALTER TABLE uploads ADD COLUMN IF NOT EXISTS private boolean NOT NULL DEFAULT false;
-- Shared: an admin's clip offered to every author as a starter sound (others' clips stay hidden).
ALTER TABLE uploads ADD COLUMN IF NOT EXISTS shared boolean NOT NULL DEFAULT false;

-- Migrate existing tables (columns added after the first release).
ALTER TABLE audio_points
  ADD COLUMN IF NOT EXISTS sync text NOT NULL DEFAULT 'individual' CHECK (sync IN ('individual','global')),
  ADD COLUMN IF NOT EXISTS start_at timestamptz;

ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS show_start_wayfinding boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS eyes_up boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS zones jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN IF NOT EXISTS published jsonb,
  ADD COLUMN IF NOT EXISTS analytics jsonb NOT NULL DEFAULT '{"cells":{},"reached":{},"sessions":0}';

-- Scout sets: waypoints-with-notes captured in the field on a phone, overlaid as a
-- read-only reference layer in the admin while authoring a course.
CREATE TABLE IF NOT EXISTS scouts (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name        text NOT NULL,
  owner_id    uuid REFERENCES users(id) ON DELETE SET NULL,
  waypoints   jsonb NOT NULL DEFAULT '[]',
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Characters: reusable guides (persona + ElevenLabs voice + idle/travelling sound),
-- assignable to a moving path point.
CREATE TABLE IF NOT EXISTS characters (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name           text NOT NULL,
  persona        text NOT NULL DEFAULT '',
  voice_id       text NOT NULL DEFAULT '',
  voice_name     text,
  idle_sound_url text,
  owner_id       uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);

-- Readable short address a course is shared under (`<site>/<slug>`). Backfilled for existing
-- courses at boot (see Courses.ensureSlugs); unique, but NULL is allowed until then.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS slug text;
-- A course is shared as `<site>/<username>/<slug>`, so the short name only has to be unique
-- per owner (ownerless courses share one namespace). Replaces the old site-wide index.
DROP INDEX IF EXISTS courses_slug_idx;
CREATE UNIQUE INDEX IF NOT EXISTS courses_owner_slug_idx
  ON courses (COALESCE(owner_id, '00000000-0000-0000-0000-000000000000'::uuid), slug);
-- The site-wide `<site>/<slug>` address courses had before user addresses: kept (frozen at
-- the switch, see Courses.freezeLegacySlugs) so links already shared keep working.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS legacy_slug text;
CREATE UNIQUE INDEX IF NOT EXISTS courses_legacy_slug_idx ON courses(legacy_slug);

-- Cover image for the start page, and authoring notes (the walk's idea + background
-- research) that brief the admin's AI assistant.
ALTER TABLE courses
  ADD COLUMN IF NOT EXISTS image_url text,
  ADD COLUMN IF NOT EXISTS idea text,
  ADD COLUMN IF NOT EXISTS background_info text;

-- The route listeners are meant to walk (a polyline), drawn on their map.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS route jsonb;

CREATE INDEX IF NOT EXISTS audio_points_course_id_idx ON audio_points(course_id);
CREATE INDEX IF NOT EXISTS courses_owner_id_idx ON courses(owner_id);
CREATE INDEX IF NOT EXISTS scouts_owner_id_idx ON scouts(owner_id);
CREATE INDEX IF NOT EXISTS characters_owner_id_idx ON characters(owner_id);

-- The admin's AI assistant conversations: per course and author, so a chat can be picked
-- up later (on any device). `seen` is a fingerprint of the course after the last reply,
-- to tell the assistant what the author changed in the editor since.
CREATE TABLE IF NOT EXISTS assistant_chats (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id   uuid NOT NULL REFERENCES courses(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title       text NOT NULL DEFAULT '',
  persona_id  text,
  messages    jsonb NOT NULL DEFAULT '[]',
  seen        jsonb,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_chats_course_user_idx ON assistant_chats(course_id, user_id, updated_at DESC);

-- Per-user daily counters for the paid AI endpoints, so the daily caps survive a restart
-- (the per-minute limits stay in memory). One row per user, endpoint group and UTC day.
CREATE TABLE IF NOT EXISTS usage_counters (
  user_id  uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bucket   text NOT NULL,
  day      date NOT NULL,
  count    integer NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, bucket, day)
);

-- One-off data migrations that must not repeat (e.g. 'upload-owners').
CREATE TABLE IF NOT EXISTS app_migrations (
  name    text PRIMARY KEY,
  ran_at  timestamptz NOT NULL DEFAULT now()
);

-- Accounts for outside authors: a public username (their walks live at `<site>/<username>/…`),
-- whether they may use the site's own AI keys, suspension, terms acceptance and a storage cap.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS username text,
  ADD COLUMN IF NOT EXISTS house_keys boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS disabled_at timestamptz,
  ADD COLUMN IF NOT EXISTS terms_accepted_at timestamptz,
  ADD COLUMN IF NOT EXISTS storage_quota_mb integer;
CREATE UNIQUE INDEX IF NOT EXISTS users_username_idx ON users(username);

-- Each author's own AI provider keys, encrypted at rest (AES-256-GCM, see lib/secrets.ts).
-- Never sent back to a browser; only the last four characters are shown.
CREATE TABLE IF NOT EXISTS user_api_keys (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider    text NOT NULL CHECK (provider IN ('elevenlabs','openrouter')),
  secret      text NOT NULL,
  last4       text NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, provider)
);

-- Invite codes for the closed beta: registering needs one. Each can be used `max_uses` times.
CREATE TABLE IF NOT EXISTS invite_codes (
  code        text PRIMARY KEY,
  note        text,
  created_by  uuid REFERENCES users(id) ON DELETE SET NULL,
  max_uses    integer NOT NULL DEFAULT 1,
  uses        integer NOT NULL DEFAULT 0,
  expires_at  timestamptz,
  revoked_at  timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Phase 2: a verified email (needed to publish; existing accounts are marked verified once),
-- and when the password last changed (tokens issued before that stop working).
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz,
  ADD COLUMN IF NOT EXISTS password_changed_at timestamptz;

-- One-time links sent by email (verify the address, reset the password). Only a SHA-256 of
-- the token is stored, so a database leak can't be turned into working links.
CREATE TABLE IF NOT EXISTS email_tokens (
  token_hash  text PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify','reset')),
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS email_tokens_user_idx ON email_tokens(user_id, purpose);

-- Listener reports about a published walk (copyright, offensive, dangerous…), for admins.
CREATE TABLE IF NOT EXISTS reports (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  course_id    uuid REFERENCES courses(id) ON DELETE CASCADE,
  reason       text NOT NULL CHECK (reason IN ('copyright','offensive','dangerous','privacy','other')),
  details      text,
  contact      text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  resolved_at  timestamptz,
  resolved_by  uuid REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS reports_open_idx ON reports(created_at DESC) WHERE resolved_at IS NULL;

-- Usernames given up (renamed or deleted account) and old walk addresses of deleted walks:
-- never handed to someone else, so printed links and QR codes can't be taken over.
-- user_id = who may take it back (NULL once the account is gone: retired for good).
CREATE TABLE IF NOT EXISTS retired_usernames (
  username    text PRIMARY KEY,
  user_id     uuid REFERENCES users(id) ON DELETE SET NULL,
  retired_at  timestamptz NOT NULL DEFAULT now()
);

-- Set when an admin unpublishes someone else's walk (moderation): its author can't simply
-- publish it again; an admin publishing it clears the lock.
ALTER TABLE courses ADD COLUMN IF NOT EXISTS moderated_at timestamptz;
