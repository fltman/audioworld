import { randomUUID } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type {
  AcousticZone,
  AnalyticsReport,
  AudioPoint,
  Coordinates,
  Course,
  CourseBundle,
  CourseInput,
  PublishedCourse,
  PublishedSnapshot,
  ReverbCharacter,
} from '@audioworld/shared';
import { courseBounds, coursePath, flightCheck, isValidSlug, isValidUsername, isWellFormedSlug, MAX_SLUG_LENGTH } from '@audioworld/shared';
import * as Courses from '../models/course';
import * as Points from '../models/point';
import * as Uploads from '../models/upload';
import * as Users from '../models/user';
import * as Reports from '../models/report';
import { sendMail } from '../lib/mail';
import { rateLimit } from '../lib/rateLimit';
import { ADMIN_URL, APP_URL } from '../env';
import { checkAudioUrl, ValidationError } from '../lib/mapping';
import { asyncHandler } from '../lib/http';
import { assertRoom } from '../lib/storage';
import {
  BUNDLE_MAX_ASSET_BYTES,
  BUNDLE_MAX_ASSETS,
  BUNDLE_MAX_AUDIO_BYTES,
  BUNDLE_MAX_POINTS,
  buildBundle,
  collectAssetUrls,
  extForAsset,
  missingUploads,
  rewritePointUrls,
  rewriteZoneUrls,
} from '../lib/bundle';
import { UPLOAD_DIR } from '../env';
import { canManageCourse, requireRole, type AuthUser, type AuthedRequest } from '../lib/auth';

export const coursesRouter = Router();

/** Load a course and ensure the caller may manage it (owner or admin), else 403/404. */
async function loadManageable(req: AuthedRequest, res: import('express').Response) {
  const course = await Courses.getCourse(req.params.courseId ?? req.params.id);
  if (!course) {
    res.status(404).json({ success: false, error: 'Course not found' });
    return null;
  }
  if (!canManageCourse(req.user, course.ownerId)) {
    res.status(403).json({ success: false, error: 'You do not have access to this course' });
    return null;
  }
  return course;
}

/** What anyone may see of a course: never the authoring notes or who owns it. */
function publicView(c: Course): Course {
  const { idea: _idea, backgroundInfo: _bg, ownerId: _owner, ...rest } = c;
  return rest;
}

/** The course as it was published: the snapshot's name, texts, zones and route over the row. */
function asPublished(c: Course, snap: PublishedSnapshot): Course {
  return {
    ...c,
    name: snap.name,
    description: snap.description,
    imageUrl: snap.imageUrl,
    showStartWayfinding: snap.showStartWayfinding,
    eyesUp: snap.eyesUp,
    zones: snap.zones,
    route: snap.route,
  };
}

/**
 * The course as this caller may see it: in full to whoever manages it, the published version
 * (public view, so no unpublished edits) to everyone else, and nothing at all (null → 404)
 * of someone else's draft.
 */
function visibleTo(user: AuthUser | undefined, c: Course): Course | null {
  if (canManageCourse(user, c.ownerId)) return c;
  const snap = Courses.snapshotFor(c);
  return snap ? publicView(asPublished(c, snap)) : null;
}

const notFound = (res: import('express').Response) =>
  res.status(404).json({ success: false, error: 'Course not found' });

function validateCourseInput(body: unknown): CourseInput {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Body must be an object');
  }
  const b = body as Record<string, unknown>;
  if (typeof b.name !== 'string' || b.name.trim() === '') {
    throw new ValidationError('Course "name" is required');
  }
  // Undefined (field omitted) means "leave unchanged" on update — updateCourse
  // COALESCEs it — so a partial PUT can't silently wipe description/flag.
  return {
    name: b.name,
    description: typeof b.description === 'string' ? b.description : undefined,
    imageUrl: parseImageUrl(b.imageUrl),
    idea: parseNotes(b.idea, 'idea'),
    backgroundInfo: parseNotes(b.backgroundInfo, 'backgroundInfo'),
    showStartWayfinding:
      typeof b.showStartWayfinding === 'boolean' ? b.showStartWayfinding : undefined,
    eyesUp: typeof b.eyesUp === 'boolean' ? b.eyesUp : undefined,
    zones: parseZones(b.zones),
    route: parseRoute(b.route),
    slug: parseSlug(b.slug),
  };
}

/** The cover image: an uploaded file or an https URL; "" clears it, undefined leaves it. */
function parseImageUrl(value: unknown): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') throw new ValidationError('"imageUrl" must be a string');
  const v = value.trim();
  if (v === '') return '';
  if (v.length > 2000 || !(/^\/uploads\/[\w.-]+$/.test(v) || /^https:\/\/\S+$/.test(v))) {
    throw new ValidationError('The cover image must be an uploaded image or an https:// link');
  }
  return v;
}

const MAX_NOTES = 20_000;

/** Free-text authoring notes (idea, background); "" clears, undefined leaves unchanged. */
function parseNotes(value: unknown, field: string): string | undefined {
  if (value == null) return undefined;
  if (typeof value !== 'string') throw new ValidationError(`"${field}" must be a string`);
  if (value.length > MAX_NOTES) throw new ValidationError(`"${field}" is too long (max ${MAX_NOTES} characters)`);
  return value;
}

/** A course's short address. Undefined (omitted) leaves it unchanged / auto-derives it. */
function parseSlug(value: unknown): string | undefined {
  if (value == null || value === '') return undefined;
  if (typeof value !== 'string' || !isValidSlug(value)) {
    throw new ValidationError(
      `The short address must be 2–${MAX_SLUG_LENGTH} lowercase letters a–z, digits and single hyphens, ` +
        'and not a reserved word like "admin" or "api"'
    );
  }
  return value;
}

/** A cell key must be a real "lat,lng" grid coordinate — not an arbitrary string, so
 *  the aggregate's key space is bounded by geography, not attacker choice. */
function isCellKey(k: string): boolean {
  if (k.length > 24) return false;
  const c = k.indexOf(',');
  if (c <= 0) return false;
  const lat = Number(k.slice(0, c));
  const lng = Number(k.slice(c + 1));
  return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
}

/** How far (degrees, ≈2 km) outside the walk's points a heatmap cell may lie. */
const ANALYTICS_MARGIN_DEG = 0.02;

/** Sanitize + cap an anonymous analytics report from an untrusted client, keeping only what
 *  belongs to this walk: its own point ids, and cells near its points. Otherwise one forged
 *  report could fill the capped aggregate with junk so real data is never counted. */
function parseAnalyticsReport(body: unknown, snapshot: PublishedSnapshot): AnalyticsReport {
  const b = (body ?? {}) as Record<string, unknown>;
  const cells: Record<string, number> = {};
  const box = courseBounds(snapshot.points);
  if (box && b.cells && typeof b.cells === 'object' && !Array.isArray(b.cells)) {
    let n = 0;
    for (const [k, v] of Object.entries(b.cells as Record<string, unknown>)) {
      if (n++ >= 4000) break;
      const secs = typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(3600, v)) : 0;
      if (!(secs > 0) || typeof k !== 'string' || !isCellKey(k)) continue;
      const [lat, lng] = k.split(',').map(Number) as [number, number];
      if (
        lat < box.minLat - ANALYTICS_MARGIN_DEG ||
        lat > box.maxLat + ANALYTICS_MARGIN_DEG ||
        lng < box.minLng - ANALYTICS_MARGIN_DEG ||
        lng > box.maxLng + ANALYTICS_MARGIN_DEG
      ) {
        continue;
      }
      cells[k] = secs;
    }
  }
  // A set: one session reaches a point once, however often the client lists it. Only this
  // walk's points count (which also rules out prototype keys like "__proto__").
  const ids = new Set(snapshot.points.map((p) => p.id));
  const reached = new Set<string>();
  if (Array.isArray(b.reached)) {
    for (const p of b.reached.slice(0, 1000)) {
      if (typeof p === 'string' && ids.has(p)) reached.add(p);
    }
  }
  return { cells, reached: [...reached] };
}

// Lightweight in-memory rate limit for the public analytics POST (single instance).
const analyticsHits = new Map<string, { count: number; resetAt: number }>();
function analyticsRateOk(ip: string): boolean {
  const now = Date.now();
  if (analyticsHits.size > 5000) {
    for (const [k, e] of analyticsHits) if (now > e.resetAt) analyticsHits.delete(k);
  }
  const e = analyticsHits.get(ip);
  if (!e || now > e.resetAt) {
    analyticsHits.set(ip, { count: 1, resetAt: now + 60_000 });
    return true;
  }
  e.count += 1;
  return e.count <= 30; // 30 posts / minute / IP
}

// A course bundle is uploaded as a file (multipart), so the base64-inlined audio
// isn't bound by express.json's small body limit. Room for the most an export holds
// (BUNDLE_MAX_AUDIO_BYTES of audio grows by 4/3 as base64, plus the JSON).
const bundleUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: Math.ceil((BUNDLE_MAX_AUDIO_BYTES * 4) / 3) + 8 * 1024 * 1024 },
});

const MAX_BUNDLE_POINTS = BUNDLE_MAX_POINTS;
const MAX_BUNDLE_ASSETS = BUNDLE_MAX_ASSETS;
const MAX_ASSET_B64 = Math.ceil((BUNDLE_MAX_ASSET_BYTES * 4) / 3) + 4; // base64 of the largest file an export takes

/** Parse + validate an uploaded .audioworld bundle from an untrusted file. */
function parseBundle(buf: Buffer): CourseBundle {
  let raw: unknown;
  try {
    raw = JSON.parse(buf.toString('utf8'));
  } catch {
    throw new ValidationError('Not a valid .audioworld file');
  }
  if (!raw || typeof raw !== 'object') throw new ValidationError('Bundle must be an object');
  const b = raw as Record<string, unknown>;
  if (b.format !== 'audioworld-course' || b.version !== 1) {
    throw new ValidationError('Unsupported bundle format or version');
  }
  const courseIn = validateCourseInput(b.course); // reuses name/zones validation
  if (!Array.isArray(b.points) || b.points.length > MAX_BUNDLE_POINTS) {
    throw new ValidationError(`Bundle "points" must be an array of at most ${MAX_BUNDLE_POINTS}`);
  }
  if (!Array.isArray(b.assets) || b.assets.length > MAX_BUNDLE_ASSETS) {
    throw new ValidationError(`Bundle "assets" must be an array of at most ${MAX_BUNDLE_ASSETS}`);
  }
  for (const a of b.assets) {
    const o = a as Record<string, unknown>;
    if (
      typeof o?.url !== 'string' ||
      typeof o?.filename !== 'string' ||
      typeof o?.mime !== 'string' ||
      typeof o?.data !== 'string'
    ) {
      throw new ValidationError('Each asset needs string url, filename, mime and data');
    }
    if (o.data.length > MAX_ASSET_B64) throw new ValidationError('An audio asset is too large');
    // Optional library name + kind: keep them only when well-formed.
    if (typeof o.description === 'string') o.description = o.description.slice(0, 500);
    else delete o.description;
    if (o.kind !== 'sfx' && o.kind !== 'voice') delete o.kind;
  }
  return {
    format: 'audioworld-course',
    version: 1,
    exportedAt: typeof b.exportedAt === 'string' ? b.exportedAt : '',
    course: courseIn,
    points: b.points as CourseBundle['points'],
    assets: b.assets as CourseBundle['assets'],
  };
}

const REVERB_CHARS: readonly ReverbCharacter[] = [
  'room',
  'hall',
  'cathedral',
  'tunnel',
  'outdoor',
];
const clamp01 = (n: number): number => Math.max(0, Math.min(1, n));

const MAX_ZONES = 200;
const MAX_ZONE_VERTICES = 1000;

const MAX_ROUTE_VERTICES = 5000;

/** The planned route: [] clears it, undefined (omitted) leaves it unchanged. */
function parseRoute(value: unknown): Coordinates[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) throw new ValidationError('"route" must be an array');
  if (value.length > MAX_ROUTE_VERTICES) throw new ValidationError(`The route has too many points (max ${MAX_ROUTE_VERTICES})`);
  if (value.length === 1) throw new ValidationError('A route needs at least 2 points');
  return value.map((c, i) => {
    const cc = c as Record<string, unknown>;
    if (
      !cc ||
      typeof cc.lat !== 'number' ||
      typeof cc.lng !== 'number' ||
      !Number.isFinite(cc.lat) ||
      !Number.isFinite(cc.lng) ||
      Math.abs(cc.lat) > 90 ||
      Math.abs(cc.lng) > 180
    ) {
      throw new ValidationError(`route[${i}] must be finite {lat, lng} in range`);
    }
    return { lat: cc.lat, lng: cc.lng };
  });
}

/** Validate acoustic zones. Undefined (omitted) means "leave unchanged" on update. */
function parseZones(value: unknown): AcousticZone[] | undefined {
  if (value == null) return undefined;
  if (!Array.isArray(value)) throw new ValidationError('"zones" must be an array');
  if (value.length > MAX_ZONES) throw new ValidationError(`Too many zones (max ${MAX_ZONES})`);
  return value.map((z, i) => {
    if (!z || typeof z !== 'object') throw new ValidationError(`zones[${i}] must be an object`);
    const o = z as Record<string, unknown>;
    if (!Array.isArray(o.polygon) || o.polygon.length < 3) {
      throw new ValidationError(`zones[${i}].polygon needs at least 3 points`);
    }
    if (o.polygon.length > MAX_ZONE_VERTICES) {
      throw new ValidationError(`zones[${i}].polygon has too many vertices`);
    }
    const polygon = o.polygon.map((c, j) => {
      const cc = c as Record<string, unknown>;
      // Require FINITE lat/lng in range — NaN/Infinity would poison point-in-polygon math.
      if (
        !cc ||
        typeof cc.lat !== 'number' ||
        typeof cc.lng !== 'number' ||
        !Number.isFinite(cc.lat) ||
        !Number.isFinite(cc.lng) ||
        Math.abs(cc.lat) > 90 ||
        Math.abs(cc.lng) > 180
      ) {
        throw new ValidationError(`zones[${i}].polygon[${j}] must be finite {lat, lng} in range`);
      }
      return { lat: cc.lat, lng: cc.lng };
    });
    const zone: AcousticZone = {
      id: typeof o.id === 'string' && o.id ? o.id : randomUUID(),
      name: typeof o.name === 'string' && o.name.trim() ? o.name : `Zone ${i + 1}`,
      polygon,
      reverb: REVERB_CHARS.includes(o.reverb as ReverbCharacter)
        ? (o.reverb as ReverbCharacter)
        : 'room',
      wet: typeof o.wet === 'number' ? clamp01(o.wet) : 0.5,
    };
    if (typeof o.ambienceUrl === 'string' && o.ambienceUrl.trim()) {
      zone.ambienceUrl = checkAudioUrl(o.ambienceUrl, `zones[${i}].ambienceUrl`);
    }
    if (typeof o.ambienceVolume === 'number') zone.ambienceVolume = clamp01(o.ambienceVolume);
    return zone;
  });
}

coursesRouter.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    // ?published=1 is the listener's catalogue: only courses that have been published.
    // Without it, the caller also sees the drafts they manage (the admin's course list).
    const user = req.user;
    const all = await Courses.listCourses({
      publishedOnly: req.query.published === '1',
      all: user?.role === 'admin',
      editorId: user?.role === 'superuser' ? user.id : null,
    });
    const data = all.map((c) => visibleTo(req.user, c)).filter((c): c is Course => c !== null);
    res.json({ success: true, data });
  })
);

// Public: resolve an old site-wide address (`<site>/<slug>`, from before user addresses) to
// its course; the client then moves to the course's `<username>/<slug>` address.
coursesRouter.get(
  '/by-slug/:slug',
  asyncHandler(async (req: AuthedRequest, res) => {
    const slug = req.params.slug.toLowerCase();
    const found = isValidSlug(slug) ? await Courses.getByLegacySlug(slug) : null;
    const data = found && visibleTo(req.user, found);
    if (!data) return void notFound(res);
    res.json({ success: true, data });
  })
);

// Public: resolve `<site>/<username>/<slug>` to its course.
coursesRouter.get(
  '/by-path/:username/:slug',
  asyncHandler(async (req: AuthedRequest, res) => {
    const username = req.params.username.toLowerCase();
    const slug = req.params.slug.toLowerCase();
    const found = isValidUsername(username) && isWellFormedSlug(slug) ? await Courses.getByPath(username, slug) : null;
    const data = found && visibleTo(req.user, found);
    if (!data) return void notFound(res);
    res.json({ success: true, data });
  })
);

// Public: an author's page — their published walks.
coursesRouter.get(
  '/by-user/:username',
  asyncHandler(async (req: AuthedRequest, res) => {
    const username = req.params.username.toLowerCase();
    if (!isValidUsername(username)) return void notFound(res);
    const all = await Courses.listByUsername(username);
    if (!all) return void notFound(res);
    const courses = all.map((c) => visibleTo(undefined, c)).filter((c): c is Course => c !== null);
    res.json({ success: true, data: { username, courses } });
  })
);

// Public: report a published walk to the admins (copyright, offensive, dangerous …).
const reportLimiter = rateLimit({ windowMs: 60 * 60_000, max: 5 });
coursesRouter.post(
  '/:id/report',
  reportLimiter,
  asyncHandler(async (req: AuthedRequest, res) => {
    const found = await Courses.getWithSnapshot(req.params.id);
    if (!found?.snapshot) return void notFound(res);
    const b = (req.body ?? {}) as { reason?: unknown; details?: unknown; contact?: unknown };
    if (!Reports.REPORT_REASONS.includes(b.reason as never)) throw new ValidationError('Pick a reason');
    const details = typeof b.details === 'string' ? b.details.trim().slice(0, 2000) || null : null;
    const contact = typeof b.contact === 'string' ? b.contact.trim().slice(0, 200) || null : null;
    const reason = b.reason as import('@audioworld/shared').ReportReason;
    await Reports.createReport(found.course.id, { reason, details, contact });
    // Tell the admins (best effort; the report is stored either way).
    const path = coursePath(found.course);
    void Reports.adminEmails().then((to) =>
      Promise.all(
        to.map((email) =>
          sendMail({
            to: email,
            subject: `AudioWorld: a walk was reported (${reason})`,
            text: [
              `"${found.course.name}" was reported: ${reason}.`,
              path ? `${APP_URL}${path}` : '',
              details ? `\n${details}` : '',
              contact ? `\nReporter contact: ${contact}` : '',
              `\nReview it in the admin: ${ADMIN_URL}/ → Users → Reports`,
            ].join('\n'),
          })
        )
      )
    ).catch((e: unknown) => console.error('[mail] report alert failed:', e));
    res.status(201).json({ success: true, data: { received: true } });
  })
);

// Take a walk off the air (its author, or an admin moderating). The draft is kept and can
// be published again.
coursesRouter.post(
  '/:id/unpublish',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const course = await loadManageable(req, res);
    if (!course) return;
    // An admin taking down someone else's walk is moderation: lock it against re-publishing.
    const moderated = req.user!.role === 'admin' && course.ownerId !== req.user!.id;
    const data = await Courses.unpublish(req.params.id, moderated);
    if (!data) return void notFound(res);
    res.json({ success: true, data });
  })
);

coursesRouter.post(
  '/',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const data = await Courses.createCourse(validateCourseInput(req.body), req.user!.id);
    res.status(201).json({ success: true, data });
  })
);

coursesRouter.get(
  '/:id',
  asyncHandler(async (req: AuthedRequest, res) => {
    const found = await Courses.getCourse(req.params.id);
    const data = found && visibleTo(req.user, found);
    if (!data) return void notFound(res);
    res.json({ success: true, data });
  })
);

coursesRouter.put(
  '/:id',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!(await loadManageable(req, res))) return;
    const data = await Courses.updateCourse(req.params.id, validateCourseInput(req.body));
    if (!data) {
      res.status(404).json({ success: false, error: 'Course not found' });
      return;
    }
    res.json({ success: true, data });
  })
);

coursesRouter.delete(
  '/:id',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!(await loadManageable(req, res))) return;
    await Courses.removeCourse(req.params.id);
    res.json({ success: true, data: { id: req.params.id } });
  })
);

// Freeze the current draft as the published version (blocked on flight-check errors).
coursesRouter.post(
  '/:id/publish',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const course = await loadManageable(req, res);
    if (!course) return;
    // Outside authors confirm their email before they can put a walk in front of the public.
    if (req.user!.role !== 'admin' && !(await Users.findById(req.user!.id))?.emailVerified) {
      res.status(403).json({
        success: false,
        error: 'Confirm your email address before publishing — use the link we emailed you, or “Send it again” in the bar at the top.',
      });
      return;
    }
    if (req.user!.role !== 'admin' && (await Courses.isModerated(course.id))) {
      res.status(403).json({
        success: false,
        error: 'An admin took this walk offline after a report. Contact audioworld@bjarby.com to have it reviewed.',
      });
      return;
    }
    const points = await Points.listByCourse(course.id);
    const missing = missingUploads([
      ...collectAssetUrls(points, course.zones ?? []),
      ...(course.imageUrl ? [course.imageUrl] : []),
    ]);
    if (missing.length) {
      const names = missing.map((u) => u.slice('/uploads/'.length));
      res.status(422).json({
        success: false,
        error: `${missing.length === 1 ? 'A sound file this walk uses no longer exists' : `${missing.length} files this walk uses no longer exist`} (${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}). Pick new ones, then publish again.`,
      });
      return;
    }
    const issues = flightCheck(points, course.zones);
    if (issues.some((i) => i.severity === 'error')) {
      res.status(422).json({
        success: false,
        error: 'Fix the flight-check errors before publishing.',
        data: issues,
      });
      return;
    }
    const snapshot: PublishedSnapshot = {
      name: course.name,
      description: course.description,
      imageUrl: course.imageUrl,
      showStartWayfinding: course.showStartWayfinding,
      eyesUp: course.eyesUp,
      zones: course.zones,
      route: course.route,
      points,
      publishedAt: new Date().toISOString(),
    };
    res.json({ success: true, data: await Courses.publish(course.id, snapshot) });
  })
);

// Public: the frozen published snapshot a listener plays. A course that was never published
// falls back to the live draft only for whoever manages it (so its author can try it).
coursesRouter.get(
  '/:id/published',
  asyncHandler(async (req: AuthedRequest, res) => {
    const found = await Courses.getWithSnapshot(req.params.id);
    if (!found) return void notFound(res);
    const { snapshot: snap } = found;
    const manages = canManageCourse(req.user, found.course.ownerId);
    if (!snap && !manages) return void notFound(res);
    const course = manages ? found.course : publicView(found.course);
    const data: PublishedCourse = snap
      ? { course: asPublished(course, snap), points: snap.points, published: true }
      : { course, points: await Points.listByCourse(req.params.id), published: false };
    res.json({ success: true, data });
  })
);

// Public: fold one anonymous, aggregate-only session report into the running counts.
coursesRouter.post(
  '/:id/analytics',
  asyncHandler(async (req, res) => {
    if (!analyticsRateOk(req.ip ?? 'unknown')) {
      res.status(429).json({ success: false, error: 'Too many requests' });
      return;
    }
    // Only published walks are walked by the public; drafts (and suspended authors' walks,
    // whose snapshot is withheld) take no reports.
    const found = await Courses.getWithSnapshot(req.params.id);
    if (!found?.snapshot) return void notFound(res);
    await Courses.mergeAnalytics(req.params.id, parseAnalyticsReport(req.body, found.snapshot));
    res.json({ success: true, data: { ok: true } });
  })
);

// Manage: the aggregate heatmap + funnel (no individual tracks exist).
coursesRouter.get(
  '/:id/analytics',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const course = await loadManageable(req, res);
    if (!course) return;
    res.json({ success: true, data: await Courses.getAnalytics(course.id) });
  })
);

// Export a course as a portable, self-contained .audioworld file (audio inlined).
coursesRouter.get(
  '/:id/export',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    const course = await loadManageable(req, res);
    if (!course) return;
    const points = await Points.listByCourse(course.id);
    const bundle = buildBundle(course, points);
    // Carry each clip's library name + kind, so an imported course's sounds keep their names.
    const meta = await Uploads.metaFor(bundle.assets.map((a) => a.filename));
    for (const a of bundle.assets) Object.assign(a, meta.get(a.filename));
    const safe = (course.name || 'course').replace(/[^\w.-]+/g, '_').slice(0, 60) || 'course';
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${safe}.audioworld"`);
    res.send(JSON.stringify(bundle));
  })
);

// Import a .audioworld file as a brand-new course owned by the importer. Assets are
// written under fresh UUID names (bundle filenames are never used as paths) and every
// audio url is rewritten, so the restored course never depends on the source instance.
coursesRouter.post(
  '/import',
  requireRole('superuser', 'admin'),
  (req, res, next) => {
    bundleUpload.single('bundle')(req, res, (err: unknown) => {
      if (err) {
        res
          .status(400)
          .json({ success: false, error: err instanceof Error ? err.message : 'Upload failed' });
        return;
      }
      next();
    });
  },
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No bundle file (field "bundle")' });
      return;
    }
    const bundle = parseBundle(req.file.buffer);

    const urlMap = new Map<string, string>();
    const writtenFiles: string[] = [];
    // If any part fails mid-import (assets included), roll back so we don't leave a
    // half-imported course and orphaned asset files behind. (Points cascade from the course.)
    let courseId: string | null = null;
    // The bundle's files count against the importer's storage cap (refused up front).
    const releaseRoom = await assertRoom(
      req.user!,
      bundle.assets.reduce((n, a) => n + Math.floor((a.data.length * 3) / 4), 0)
    );
    try {
      for (const asset of bundle.assets) {
        const name = randomUUID() + extForAsset(asset);
        writtenFiles.push(name);
        writeFileSync(join(UPLOAD_DIR, name), Buffer.from(asset.data, 'base64'));
        urlMap.set(asset.url, `/uploads/${name}`);
        if (asset.description || asset.kind) await Uploads.setMeta(name, asset.description ?? '', asset.kind ?? null);
        await Uploads.claim(name, req.user!.id);
      }
      const zones = rewriteZoneUrls(bundle.course.zones ?? [], urlMap);
      const { imageUrl } = bundle.course;
      const course = await Courses.createCourse(
        { ...bundle.course, zones, imageUrl: imageUrl ? (urlMap.get(imageUrl) ?? imageUrl) : imageUrl },
        req.user!.id
      );
      courseId = course.id;
      // Points get fresh ids here, so "next" links are re-pointed once they all exist.
      const idMap = new Map<string, string>();
      const created: Array<{ point: AudioPoint; next: string[] }> = [];
      for (const point of bundle.points) {
        const { next, ...rest } = rewritePointUrls(point, urlMap);
        const p = await Points.create(course.id, rest);
        if (typeof point.id === 'string') idMap.set(point.id, p.id);
        if (next?.length) created.push({ point: p, next });
      }
      for (const { point, next } of created) {
        const { id, courseId: _c, createdAt: _a, updatedAt: _u, ...input } = point;
        const mapped = next.map((n) => idMap.get(n)).filter((n): n is string => !!n);
        if (mapped.length) await Points.update(id, { ...input, next: mapped });
      }
      res.status(201).json({ success: true, data: course });
    } catch (err) {
      if (courseId) await Courses.removeCourse(courseId).catch(() => {});
      for (const name of writtenFiles) {
        try {
          rmSync(join(UPLOAD_DIR, name), { force: true });
          await Uploads.deleteMeta(name);
        } catch {
          /* best-effort cleanup */
        }
      }
      throw err;
    } finally {
      releaseRoom();
    }
  })
);

coursesRouter.get(
  '/:courseId/points',
  asyncHandler(async (req: AuthedRequest, res) => {
    const found = await Courses.getWithSnapshot(req.params.courseId);
    if (!found) return void notFound(res);
    // The live draft points go to whoever manages the course; everyone else gets the published
    // snapshot's points (unpublished edits stay private), and nothing of a draft.
    if (canManageCourse(req.user, found.course.ownerId)) {
      res.json({ success: true, data: await Points.listByCourse(req.params.courseId) });
      return;
    }
    if (!found.snapshot) return void notFound(res);
    res.json({ success: true, data: found.snapshot.points });
  })
);

coursesRouter.post(
  '/:courseId/points',
  requireRole('superuser', 'admin'),
  asyncHandler(async (req: AuthedRequest, res) => {
    if (!(await loadManageable(req, res))) return;
    const data = await Points.create(req.params.courseId, req.body);
    res.status(201).json({ success: true, data });
  })
);
