import type {
  AcousticZone,
  AnalyticsReport,
  Coordinates,
  Course,
  CourseAnalytics,
  CourseInput,
  PublishedSnapshot,
} from '@audioworld/shared';
import { MAX_SLUG_LENGTH, slugify } from '@audioworld/shared';
import { pool } from '../db/pool';

const emptyAnalytics = (): CourseAnalytics => ({ cells: {}, reached: {}, sessions: 0 });

/** The aggregate analytics for a course (never individual tracks). */
export async function getAnalytics(id: string): Promise<CourseAnalytics> {
  const { rows } = await pool.query<{ analytics: CourseAnalytics | null }>(
    'SELECT analytics FROM courses WHERE id = $1',
    [id]
  );
  return rows[0]?.analytics ?? emptyAnalytics();
}

/** Hard caps so the aggregate blob can never grow without bound (DoS guard). */
const MAX_CELLS = 6000;
const MAX_REACHED = 1000;

/**
 * Fold one anonymous session report into the running aggregate — atomically, under a
 * row lock, so concurrent posts can't lose updates, and bounded so a hostile client
 * can't inflate the JSONB blob indefinitely.
 */
export async function mergeAnalytics(id: string, report: AnalyticsReport): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ analytics: CourseAnalytics | null }>(
      'SELECT analytics FROM courses WHERE id = $1 FOR UPDATE',
      [id]
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return; // unknown course — nothing to merge
    }
    const agg = rows[0].analytics ?? emptyAnalytics();
    for (const [cell, secs] of Object.entries(report.cells)) {
      if (agg.cells[cell] != null || Object.keys(agg.cells).length < MAX_CELLS) {
        agg.cells[cell] = (agg.cells[cell] ?? 0) + secs;
      }
    }
    for (const pid of report.reached) {
      if (agg.reached[pid] != null || Object.keys(agg.reached).length < MAX_REACHED) {
        agg.reached[pid] = (agg.reached[pid] ?? 0) + 1;
      }
    }
    agg.sessions += 1;
    await client.query('UPDATE courses SET analytics = $1 WHERE id = $2', [JSON.stringify(agg), id]);
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

interface CourseRow {
  id: string;
  name: string;
  description: string | null;
  image_url: string | null;
  idea: string | null;
  background_info: string | null;
  owner_id: string | null;
  show_start_wayfinding: boolean;
  eyes_up: boolean;
  zones: AcousticZone[] | null;
  route: Coordinates[] | null;
  published: PublishedSnapshot | null;
  slug: string | null;
  created_at: Date;
  updated_at: Date;
}

/** The published snapshot each loaded course came with (see snapshotFor). */
const snapshots = new WeakMap<Course, PublishedSnapshot | null>();

/** The published snapshot stored with a course this module loaded (null if never published). */
export function snapshotFor(c: Course): PublishedSnapshot | null {
  return snapshots.get(c) ?? null;
}

function rowToCourse(row: CourseRow): Course {
  const course: Course = {
    id: row.id,
    name: row.name,
    description: row.description ?? undefined,
    // '' is how an author clears these (COALESCE keeps a stored value on null).
    imageUrl: row.image_url || undefined,
    idea: row.idea || undefined,
    backgroundInfo: row.background_info || undefined,
    ownerId: row.owner_id ?? null,
    slug: row.slug ?? undefined,
    showStartWayfinding: row.show_start_wayfinding,
    eyesUp: row.eyes_up,
    zones: row.zones ?? [],
    route: row.route?.length ? row.route : undefined,
    publishedAt: row.published?.publishedAt ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
  snapshots.set(course, row.published ?? null);
  return course;
}

/** Freeze a playable snapshot as the published version. */
export async function publish(id: string, snapshot: PublishedSnapshot): Promise<Course | null> {
  // Publishing is not a content edit — leave updated_at alone so a freshly published
  // course reads as "no unpublished changes" (publishedAt >= updatedAt).
  const { rows } = await pool.query<CourseRow>(
    'UPDATE courses SET published = $1 WHERE id = $2 RETURNING *',
    [JSON.stringify(snapshot), id]
  );
  return rows[0] ? rowToCourse(rows[0]) : null;
}

/** A course + its published snapshot (if any) in a single query — the hot listener read. */
export async function getWithSnapshot(
  id: string
): Promise<{ course: Course; snapshot: PublishedSnapshot | null } | null> {
  const { rows } = await pool.query<CourseRow>('SELECT * FROM courses WHERE id = $1', [id]);
  return rows[0] ? { course: rowToCourse(rows[0]), snapshot: rows[0].published ?? null } : null;
}

export async function listCourses({ publishedOnly = false } = {}): Promise<Course[]> {
  // Bounded so the public list endpoint can't return an unbounded payload.
  const { rows } = await pool.query<CourseRow>(
    `SELECT * FROM courses ${publishedOnly ? 'WHERE published IS NOT NULL' : ''}
     ORDER BY created_at ASC LIMIT 1000`
  );
  return rows.map(rowToCourse);
}

/** The course shared under a short address, or null. */
export async function getBySlug(slug: string): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>('SELECT * FROM courses WHERE slug = $1', [slug]);
  return rows[0] ? rowToCourse(rows[0]) : null;
}

/** A short-address clash, surfaced to the client as 409 by the error middleware. */
const slugTaken = (slug: string) =>
  Object.assign(new Error(`The short address "${slug}" is already used by another course`), { status: 409 });

const isSlugClash = (e: unknown): boolean =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === 'courses_slug_idx';

/** A free short address: `base`, else `base-2`, `base-3`, … (`exceptId`'s own slug doesn't count).
 *  A long base is shortened to fit the suffix, so the candidates themselves are looked up
 *  (a `base-%` pattern would miss the shortened ones and hand out the same slug twice). */
async function freeSlug(base: string, exceptId: string | null = null): Promise<string> {
  const candidate = (n: number) =>
    n === 1 ? base : `${base.slice(0, MAX_SLUG_LENGTH - 1 - String(n).length).replace(/-+$/, '')}-${n}`;
  for (let from = 1; from < 10_000; from += 200) {
    const batch = Array.from({ length: 200 }, (_, i) => candidate(from + i));
    const { rows } = await pool.query<{ slug: string }>(
      'SELECT slug FROM courses WHERE slug = ANY($1) AND id IS DISTINCT FROM $2',
      [batch, exceptId]
    );
    const taken = new Set(rows.map((r) => r.slug));
    const free = batch.find((s) => !taken.has(s));
    if (free) return free;
  }
  throw slugTaken(base);
}

/** Whether another course already uses `slug`. */
async function slugInUse(slug: string, exceptId: string | null): Promise<boolean> {
  const { rows } = await pool.query('SELECT 1 FROM courses WHERE slug = $1 AND id IS DISTINCT FROM $2', [
    slug,
    exceptId,
  ]);
  return rows.length > 0;
}

/** Give every course that has no short address one, derived from its name (run at boot). */
export async function ensureSlugs(): Promise<number> {
  const { rows } = await pool.query<{ id: string; name: string }>(
    'SELECT id, name FROM courses WHERE slug IS NULL ORDER BY created_at ASC'
  );
  for (const r of rows) {
    await pool.query('UPDATE courses SET slug = $1 WHERE id = $2', [await freeSlug(slugify(r.name), r.id), r.id]);
  }
  return rows.length;
}

export async function getCourse(id: string): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>(
    'SELECT * FROM courses WHERE id = $1',
    [id]
  );
  return rows[0] ? rowToCourse(rows[0]) : null;
}

export async function createCourse(
  input: CourseInput,
  ownerId: string | null = null
): Promise<Course> {
  if (input.slug && (await slugInUse(input.slug, null))) throw slugTaken(input.slug);
  // An auto-derived address can still race another insert; retry with the next free one.
  for (let attempt = 0; ; attempt++) {
    const slug = input.slug ?? (await freeSlug(slugify(input.name)));
    try {
      const { rows } = await pool.query<CourseRow>(
        `INSERT INTO courses
           (name, description, owner_id, show_start_wayfinding, eyes_up, zones, slug, image_url, idea, background_info, route)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
        [
          input.name,
          input.description ?? null,
          ownerId,
          input.showStartWayfinding ?? false,
          input.eyesUp ?? false,
          JSON.stringify(input.zones ?? []),
          slug,
          input.imageUrl ?? null,
          input.idea ?? null,
          input.backgroundInfo ?? null,
          input.route?.length ? JSON.stringify(input.route) : null,
        ]
      );
      return rowToCourse(rows[0]!);
    } catch (e) {
      if (!isSlugClash(e)) throw e;
      if (input.slug || attempt >= 2) throw slugTaken(slug);
    }
  }
}

export async function updateCourse(
  id: string,
  input: CourseInput
): Promise<Course | null> {
  // COALESCE: a null param (field omitted in the input) keeps the stored value, so a
  // partial update never wipes description/flag. An explicit "" / false still applies.
  // The short address only changes when one is given — renaming a course keeps its link.
  if (input.slug && (await slugInUse(input.slug, id))) throw slugTaken(input.slug);
  try {
    const { rows } = await pool.query<CourseRow>(
      `UPDATE courses SET
         name = $1,
         description = COALESCE($2, description),
         show_start_wayfinding = COALESCE($3, show_start_wayfinding),
         eyes_up = COALESCE($4, eyes_up),
         zones = COALESCE($5, zones),
         slug = COALESCE($6, slug),
         image_url = COALESCE($8, image_url),
         idea = COALESCE($9, idea),
         background_info = COALESCE($10, background_info),
         -- [] clears the route (stored as NULL); null leaves it unchanged.
         route = CASE WHEN $11::jsonb IS NULL THEN route WHEN $11::jsonb = '[]'::jsonb THEN NULL ELSE $11::jsonb END,
         updated_at = now()
       WHERE id = $7 RETURNING *`,
      [
        input.name,
        input.description ?? null,
        input.showStartWayfinding ?? null,
        input.eyesUp ?? null,
        input.zones != null ? JSON.stringify(input.zones) : null,
        input.slug ?? null,
        id,
        input.imageUrl ?? null,
        input.idea ?? null,
        input.backgroundInfo ?? null,
        input.route != null ? JSON.stringify(input.route) : null,
      ]
    );
    return rows[0] ? rowToCourse(rows[0]) : null;
  } catch (e) {
    if (input.slug && isSlugClash(e)) throw slugTaken(input.slug);
    throw e;
  }
}

export async function removeCourse(id: string): Promise<boolean> {
  const { rowCount } = await pool.query('DELETE FROM courses WHERE id = $1', [id]);
  return (rowCount ?? 0) > 0;
}
