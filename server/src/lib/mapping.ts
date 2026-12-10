import type {
  AudioPoint,
  Coordinates,
  FollowMode,
  LocalizedClip,
  PathEndBehavior,
  PathStop,
  PlaybackOptions,
  PointType,
  SyncMode,
} from '@audioworld/shared';
import { DEFAULT_PLAYBACK } from '@audioworld/shared';
import { CORS_ORIGIN } from '../env';

/** Thrown on bad client input; the error handler maps it to HTTP 400. */
export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

/**
 * An audio address a course may hold: one of our own files (/uploads/…) or an https link.
 * Anything else (http:, javascript:, data:, another scheme) is refused — a published walk
 * must not make listeners' phones call out to arbitrary hosts or schemes.
 */
export function checkAudioUrl(url: string, what: string): string {
  let u = url.trim();
  // The library's "copy URL" gives our own file's full address (http://localhost:3001/… in
  // dev, https://<site>/… in prod): store it as the plain /uploads/ path it stands for.
  const own = ownUploadPath(u);
  if (own) u = own;
  if (u === '' || u.startsWith('/uploads/') || /^https:\/\/[^\s]+$/i.test(u)) return u;
  throw new ValidationError(`${what} must be an uploaded clip (/uploads/…) or an https:// link`);
}

/** `/uploads/<file>` if `u` is an absolute link to one of this server's own uploads. */
function ownUploadPath(u: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(u);
  } catch {
    return null;
  }
  if (!/^\/uploads\/[A-Za-z0-9._-]{1,180}$/.test(parsed.pathname) || parsed.search || parsed.hash) return null;
  const host = parsed.hostname;
  const site = CORS_ORIGIN !== '*' ? safeHost(CORS_ORIGIN) : null;
  const local = host === 'localhost' || host === '127.0.0.1';
  return local || (site != null && host === site) ? parsed.pathname : null;
}

function safeHost(origin: string): string | null {
  try {
    return new URL(origin).hostname;
  } catch {
    return null;
  }
}

/** Raw shape of an `audio_points` row as returned by pg. */
export interface PointRow {
  id: string;
  course_id: string;
  name: string;
  type: string;
  audio_kind: string;
  audio_url: string;
  audio_title: string | null;
  audio_description: string | null;
  audio_tags: string[] | null;
  volume: number | string;
  playback: PlaybackOptions;
  config: Record<string, unknown>;
  sync: string | null;
  start_at: Date | null;
  created_at: Date;
  updated_at: Date;
}

/** Column values ready to be written to `audio_points`. */
export interface PointColumns {
  course_id: string;
  name: string;
  type: PointType;
  audio_kind: 'url' | 'upload';
  audio_url: string;
  audio_title: string | null;
  audio_description: string | null;
  audio_tags: string[] | null;
  volume: number;
  playback: PlaybackOptions;
  config: Record<string, unknown>;
  sync: SyncMode;
  start_at: Date | null;
}

const POINT_TYPES: readonly PointType[] = [
  'static',
  'static_circling',
  'path',
  'follow_user',
  'path_triggered',
];

/**
 * Rebuild a domain `AudioPoint` from a row. Spreading `config` supplies the
 * type-specific geometry (center/radius/path/speed/...), completing the union.
 */
export function rowToPoint(row: PointRow): AudioPoint {
  // Localized clips ride inside `config` (no dedicated column); lift them back under
  // audio.variants and keep them out of the geometry spread.
  const { audioVariants, ...geometry } = row.config as Record<string, unknown> & {
    audioVariants?: LocalizedClip[];
  };
  return {
    id: row.id,
    courseId: row.course_id,
    name: row.name,
    type: row.type as PointType,
    audio: {
      kind: row.audio_kind as 'url' | 'upload',
      url: row.audio_url,
      title: row.audio_title ?? undefined,
      description: row.audio_description ?? undefined,
      tags: row.audio_tags ?? undefined,
      ...(audioVariants && audioVariants.length ? { variants: audioVariants } : {}),
    },
    playback: row.playback,
    volume: Number(row.volume),
    sync: (row.sync as SyncMode) ?? 'individual',
    startAt: row.start_at ? row.start_at.getTime() : undefined,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    ...geometry,
  } as AudioPoint;
}

/** Validate an audio.variants array from client input. Returns null when absent/empty. */
function parseVariants(value: unknown): LocalizedClip[] | null {
  if (value == null) return null;
  if (!Array.isArray(value)) throw new ValidationError('audio.variants must be an array');
  if (value.length > 20) throw new ValidationError('at most 20 audio variants');
  const out: LocalizedClip[] = [];
  for (const v of value) {
    const o = asObject(v, 'audio.variants[]');
    if (typeof o.lang !== 'string' || o.lang.trim() === '') {
      throw new ValidationError('each audio variant needs a "lang"');
    }
    if (o.kind !== 'url' && o.kind !== 'upload') {
      throw new ValidationError('audio variant "kind" must be "url" or "upload"');
    }
    if (typeof o.url !== 'string' || o.url.trim() === '') {
      throw new ValidationError('each audio variant needs a "url"');
    }
    out.push({
      lang: o.lang.trim(),
      kind: o.kind,
      url: checkAudioUrl(o.url, 'audio variant url'),
      ...(typeof o.title === 'string' ? { title: o.title } : {}),
    });
  }
  return out.length ? out : null;
}

/**
 * Validate an `AudioPointInput` body and split it into common columns plus a
 * `config` object holding only the geometry relevant to its type.
 */
export function pointInputToColumns(input: unknown, courseId: string): PointColumns {
  const body = asObject(input, 'body');

  const type = body.type;
  if (typeof type !== 'string' || !POINT_TYPES.includes(type as PointType)) {
    throw new ValidationError(
      `Invalid point "type"; expected one of ${POINT_TYPES.join(', ')}`
    );
  }
  const pointType = type as PointType;

  if (typeof body.name !== 'string' || body.name.trim() === '') {
    throw new ValidationError('Point "name" is required');
  }

  const audio = asObject(body.audio, 'audio');
  if (audio.kind !== 'url' && audio.kind !== 'upload') {
    throw new ValidationError('audio.kind must be "url" or "upload"');
  }
  // The url may be empty for a not-yet-voiced point (e.g. a discovered place awaiting
  // narration). flightCheck flags such points as errors and publish stays blocked until
  // they're voiced, so a silent point can never ship by accident.
  if (typeof audio.url !== 'string') {
    throw new ValidationError('audio.url must be a string');
  }
  const audioUrl = checkAudioUrl(audio.url, 'audio.url');

  let audioTags: string[] | null = null;
  if (Array.isArray(audio.tags)) {
    audioTags = audio.tags.slice(0, 50).map((t) => String(t).slice(0, 60));
  } else if (audio.tags != null) {
    throw new ValidationError('audio.tags must be an array of strings');
  }

  let volume = 1;
  if (body.volume != null) {
    volume = num(body.volume, 'volume');
    if (volume < 0 || volume > 1) {
      throw new ValidationError('volume must be between 0 and 1');
    }
  }

  const sync: SyncMode = body.sync === 'global' ? 'global' : 'individual';
  // A global point needs a shared clock anchor. Honor a client-supplied startAt
  // (e.g. to re-sync a journey), otherwise anchor it at creation time.
  let startAt: Date | null = null;
  if (sync === 'global') {
    startAt = body.startAt != null ? new Date(num(body.startAt, 'startAt')) : new Date();
    // Year 2000 to 2200: anything else is a garbled anchor (and Postgres rejects huge ones).
    const ms = startAt.getTime();
    if (!Number.isFinite(ms) || ms < 946_684_800_000 || ms > 7_258_118_400_000) {
      throw new ValidationError('startAt is not a valid time');
    }
  }

  // Story flags apply to every type, so they live alongside the geometry in `config`
  // (rowToPoint spreads config back onto the point) — no dedicated columns needed.
  const config = configForType(pointType, body);
  const setsFlags = flagList(body.setsFlags, 'setsFlags');
  if (setsFlags) config.setsFlags = setsFlags;
  const requiresFlags = flagList(body.requiresFlags, 'requiresFlags');
  if (requiresFlags) config.requiresFlags = requiresFlags;
  if (body.height != null) config.height = num(body.height, 'height');
  if (body.hidden === true) config.hidden = true;
  if (body.next != null) {
    if (!Array.isArray(body.next)) throw new ValidationError('"next" must be an array of point ids');
    const next = [...new Set(body.next.filter((v): v is string => typeof v === 'string' && v.trim() !== '').map((v) => v.trim().slice(0, 64)))];
    if (next.length > 20) throw new ValidationError('A point can have at most 20 next sounds');
    if (next.length) config.next = next;
  }
  if (typeof body.flagGroup === 'string' && body.flagGroup.trim()) {
    config.flagGroup = body.flagGroup.trim().slice(0, 60);
  }
  const variants = parseVariants(audio.variants);
  if (variants) config.audioVariants = variants;
  // Every point is loaded whole on each course read, publish and assistant turn: keep one
  // point from carrying megabytes (the request limit alone allows 4 MB a point).
  if (JSON.stringify(config).length > MAX_POINT_CONFIG_CHARS) {
    throw new ValidationError('This point holds too much data (shorten its path or stops)');
  }

  return {
    course_id: courseId,
    name: body.name.slice(0, 200),
    type: pointType,
    audio_kind: audio.kind,
    audio_url: audioUrl,
    audio_title: typeof audio.title === 'string' ? audio.title.slice(0, 300) : null,
    audio_description: typeof audio.description === 'string' ? audio.description.slice(0, 20_000) : null,
    audio_tags: audioTags,
    volume,
    playback: normalizePlayback(body.playback),
    config,
    sync,
    start_at: startAt,
  };
}

function configForType(
  type: PointType,
  body: Record<string, unknown>
): Record<string, unknown> {
  switch (type) {
    case 'static': {
      const config: Record<string, unknown> = {
        center: coord(body.center, 'center'),
        radius: pos(body.radius, 'radius'),
      };
      if (body.triggerRadius != null) {
        const triggerRadius = num(body.triggerRadius, 'triggerRadius');
        if (triggerRadius < 0) throw new ValidationError('triggerRadius must be >= 0');
        config.triggerRadius = triggerRadius;
      }
      if (body.stillSec != null) {
        const stillSec = num(body.stillSec, 'stillSec');
        if (stillSec < 0) throw new ValidationError('stillSec must be >= 0');
        if (stillSec > 0) config.stillSec = stillSec;
      }
      if (body.fleeOnMove) config.fleeOnMove = true;
      addDirectional(config, body);
      return config;
    }
    case 'static_circling':
      return {
        center: coord(body.center, 'center'),
        circleRadius: pos(body.circleRadius, 'circleRadius'),
        speed: nonNeg(body.speed, 'speed'),
        radius: pos(body.radius, 'radius'),
      };
    case 'path': {
      const path = coordArray(body.path, 'path');
      const config: Record<string, unknown> = {
        path,
        stops: pathStops(body.stops, path.length),
        radius: pos(body.radius, 'radius'),
        speed: nonNeg(body.speed, 'speed'),
        endBehavior: endBehavior(body.endBehavior),
      };
      addWaitAndWayfinding(config, body);
      return config;
    }
    case 'follow_user': {
      const config: Record<string, unknown> = {
        center: coord(body.center, 'center'),
        initialRadius: pos(body.initialRadius, 'initialRadius'),
      };
      if (body.mode != null) config.mode = followMode(body.mode);
      if (body.maxSpeed != null) config.maxSpeed = nonNeg(body.maxSpeed, 'maxSpeed');
      if (body.disengageDistance != null)
        config.disengageDistance = nonNeg(body.disengageDistance, 'disengageDistance');
      if (body.followRadius != null) config.followRadius = nonNeg(body.followRadius, 'followRadius');
      if (body.followSpeed != null) config.followSpeed = nonNeg(body.followSpeed, 'followSpeed');
      return config;
    }
    case 'path_triggered': {
      const path = coordArray(body.path, 'path');
      const config: Record<string, unknown> = {
        path,
        stops: pathStops(body.stops, path.length),
        triggerRadius: pos(body.triggerRadius, 'triggerRadius'),
        speed: nonNeg(body.speed, 'speed'),
        endBehavior: endBehavior(body.endBehavior),
      };
      addWaitAndWayfinding(config, body);
      return config;
    }
  }
}

/** Copy the optional wait-for-listener + wayfinding settings shared by both path types. */
function addWaitAndWayfinding(config: Record<string, unknown>, body: Record<string, unknown>): void {
  if (body.waitForListener != null) config.waitForListener = Boolean(body.waitForListener);
  if (body.waitRadius != null) {
    const r = num(body.waitRadius, 'waitRadius');
    if (r < 0) throw new ValidationError('waitRadius must be >= 0');
    config.waitRadius = r;
  }
  if (body.showWayfinding != null) config.showWayfinding = Boolean(body.showWayfinding);
  if (typeof body.characterId === 'string' && body.characterId) config.characterId = body.characterId;
  addDirectional(config, body);
}

/** Directional audibility (facing bearing + wedge spread). Stored only when the wedge is
 *  actually limited (spread < 360); omitted/full = omnidirectional. */
function addDirectional(config: Record<string, unknown>, body: Record<string, unknown>): void {
  if (body.facing == null && body.spread == null) return;
  const spread = num(body.spread, 'spread');
  if (spread <= 0 || spread > 360) throw new ValidationError('spread must be between 1 and 360');
  if (spread >= 360) return; // full circle = omnidirectional; don't store
  let facing = num(body.facing, 'facing');
  facing = ((facing % 360) + 360) % 360;
  config.facing = facing;
  config.spread = spread;
}

function followMode(value: unknown): FollowMode {
  if (value === 'attach' || value === 'chase' || value === 'orbit' || value === 'sideToSide') {
    return value;
  }
  throw new ValidationError('mode must be "attach", "chase", "orbit" or "sideToSide"');
}

/** Normalize a story-flag list: trimmed non-empty strings, or undefined if none. */
const MAX_PATH_VERTICES = 5000;
const MAX_POINT_CONFIG_CHARS = 512 * 1024;

function flagList(value: unknown, field: string): string[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) throw new ValidationError(`"${field}" must be an array of strings`);
  if (value.length > 50) throw new ValidationError(`"${field}" can have at most 50 flags`);
  const flags = value.map((f) => String(f).trim().slice(0, 60)).filter((f) => f.length > 0);
  return flags.length > 0 ? flags : undefined;
}

function normalizePlayback(value: unknown): PlaybackOptions {
  if (!value || typeof value !== 'object') return { ...DEFAULT_PLAYBACK };
  const v = value as Record<string, unknown>;
  const playback: PlaybackOptions = {
    loop: v.loop == null ? DEFAULT_PLAYBACK.loop : Boolean(v.loop),
    stopAfter: v.stopAfter == null ? DEFAULT_PLAYBACK.stopAfter : Boolean(v.stopAfter),
    reload: v.reload == null ? DEFAULT_PLAYBACK.reload : Boolean(v.reload),
  };
  if (v.loopGapSec != null) {
    const gap = Number(v.loopGapSec);
    if (Number.isFinite(gap) && gap >= 0) playback.loopGapSec = gap;
  }
  return playback;
}

function asObject(value: unknown, field: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ValidationError(`"${field}" must be an object`);
  }
  return value as Record<string, unknown>;
}

function num(value: unknown, field: string): number {
  // Number('') is 0: an emptied form field must not silently become zero.
  const n = typeof value === 'string' ? (value.trim() === '' ? NaN : Number(value)) : (value as number);
  if (typeof n !== 'number' || !Number.isFinite(n)) {
    throw new ValidationError(`"${field}" must be a finite number`);
  }
  return n;
}

/** A size that must be above zero (a radius of 0 is never audible; a circle of 0 divides by zero). */
function pos(value: unknown, field: string): number {
  const n = num(value, field);
  if (n <= 0) throw new ValidationError(`"${field}" must be greater than 0`);
  return n;
}

/** A speed or distance that may be 0 but not negative. */
function nonNeg(value: unknown, field: string): number {
  const n = num(value, field);
  if (n < 0) throw new ValidationError(`"${field}" must be 0 or more`);
  return n;
}

function coord(value: unknown, field: string): Coordinates {
  const v = asObject(value, field);
  return { lat: num(v.lat, `${field}.lat`), lng: num(v.lng, `${field}.lng`) };
}

function coordArray(value: unknown, field: string): Coordinates[] {
  if (!Array.isArray(value) || value.length < 2) {
    throw new ValidationError(`"${field}" must be an array of at least 2 coordinates`);
  }
  if (value.length > MAX_PATH_VERTICES) {
    throw new ValidationError(`"${field}" can have at most ${MAX_PATH_VERTICES} corners`);
  }
  return value.map((c, i) => coord(c, `${field}[${i}]`));
}

function endBehavior(value: unknown): PathEndBehavior {
  if (value === 'loop' || value === 'reverse' || value === 'stop') return value;
  throw new ValidationError('endBehavior must be "loop", "reverse" or "stop"');
}

function pathStops(value: unknown, pathLen: number): PathStop[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new ValidationError('"stops" must be an array');
  return value.map((s, i) => {
    const o = asObject(s, `stops[${i}]`);
    const index = num(o.index, `stops[${i}].index`);
    if (!Number.isInteger(index) || index < 0 || index >= pathLen) {
      throw new ValidationError(`stops[${i}].index is out of range`);
    }
    const dwellSec = num(o.dwellSec, `stops[${i}].dwellSec`);
    if (dwellSec < 0) throw new ValidationError(`stops[${i}].dwellSec must be >= 0`);
    const stop: PathStop = { index, dwellSec };
    if (o.audio != null) {
      const a = asObject(o.audio, `stops[${i}].audio`);
      if (a.kind !== 'url' && a.kind !== 'upload') {
        throw new ValidationError(`stops[${i}].audio.kind must be "url" or "upload"`);
      }
      if (typeof a.url !== 'string' || a.url.trim() === '') {
        throw new ValidationError(`stops[${i}].audio.url is required`);
      }
      stop.audio = {
        kind: a.kind,
        url: checkAudioUrl(a.url, `stops[${i}].audio.url`),
        title: typeof a.title === 'string' ? a.title : undefined,
      };
    }
    if (typeof o.facts === 'string' && o.facts.trim()) stop.facts = o.facts;
    if (typeof o.characterId === 'string' && o.characterId) stop.characterId = o.characterId;
    return stop;
  });
}
