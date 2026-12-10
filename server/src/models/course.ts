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
    // Running key counts (not Object.keys per entry: this runs under the row lock).
    let cellCount = Object.keys(agg.cells).length;
    for (const [cell, secs] of Object.entries(report.cells)) {
      if (Object.hasOwn(agg.cells, cell)) agg.cells[cell] = (agg.cells[cell] ?? 0) + secs;
      else if (cellCount < MAX_CELLS) {
        agg.cells[cell] = secs;
        cellCount++;
      }
    }
    let reachedCount = Object.keys(agg.reached).length;
    for (const pid of report.reached) {
      if (Object.hasOwn(agg.reached, pid)) agg.reached[pid] = (agg.reached[pid] ?? 0) + 1;
      else if (reachedCount < MAX_REACHED) {
        agg.reached[pid] = 1;
        reachedCount++;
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
  legacy_slug: string | null;
  /** Joined from users: the owner's username, and whether the owner is suspended. */
  owner_username?: string | null;
  owner_disabled?: boolean | null;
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
    ownerUsername: row.owner_username ?? null,
    legacySlug: row.legacy_slug ?? null,
    showStartWayfinding: row.show_start_wayfinding,
    eyesUp: row.eyes_up,
    zones: row.zones ?? [],
    route: row.route?.length ? row.route : undefined,
    publishedAt: row.published?.publishedAt ?? null,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
  };
  // A suspended owner's walks are off the air: the public sees no published version.
  snapshots.set(course, row.owner_disabled ? null : (row.published ?? null));
  return course;
}

/** Course columns plus the owner's username / suspension, for reads. */
const SELECT_COURSE = `SELECT c.*, u.username AS owner_username, (u.disabled_at IS NOT NULL) AS owner_disabled
  FROM courses c LEFT JOIN users u ON u.id = c.owner_id`;

/** Wrap a write that RETURNs course rows so the result carries the owner columns too. */
const withOwner = (sql: string) =>
  `WITH c AS (${sql}) SELECT c.*, u.username AS owner_username, (u.disabled_at IS NOT NULL) AS owner_disabled
   FROM c LEFT JOIN users u ON u.id = c.owner_id`;

/** Take a course off the air: listeners can no longer open it (the author keeps the draft). */
export async function unpublish(id: string, moderated = false): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>(
    withOwner(
      'UPDATE courses SET published = NULL, moderated_at = CASE WHEN $2 THEN now() ELSE moderated_at END WHERE id = $1 RETURNING *'
    ),
    [id, moderated]
  );
  return rows[0] ? rowToCourse(rows[0]) : null;
}

/** Freeze a playable snapshot as the published version. */
export async function publish(id: string, snapshot: PublishedSnapshot): Promise<Course | null> {
  // Publishing is not a content edit — leave updated_at alone so a freshly published
  // course reads as "no unpublished changes" (publishedAt >= updatedAt).
  const { rows } = await pool.query<CourseRow>(
    // Only an admin gets this far on a moderated walk (see the route): publishing clears the lock.
    withOwner('UPDATE courses SET published = $1, moderated_at = NULL WHERE id = $2 RETURNING *'),
    [JSON.stringify(snapshot), id]
  );
  return rows[0] ? rowToCourse(rows[0]) : null;
}

/** A course + its published snapshot (if any) in a single query — the hot listener read. */
export async function getWithSnapshot(
  id: string
): Promise<{ course: Course; snapshot: PublishedSnapshot | null } | null> {
  const { rows } = await pool.query<CourseRow>(`${SELECT_COURSE} WHERE c.id = $1`, [id]);
  if (!rows[0]) return null;
  const course = rowToCourse(rows[0]);
  return { course, snapshot: snapshotFor(course) };
}

/**
 * Courses for a list, oldest first. `publishedOnly`: the public catalogue. Otherwise `editorId`
 * (an author) gets their own walks plus everyone's published ones, and `all` (an admin) every
 * course. Filtered in SQL before the bound, so the cap can't hide newer walks behind older
 * ones nobody can see; past the cap the NEWEST are kept.
 */
export async function listCourses({
  publishedOnly = false,
  editorId = null as string | null,
  all = false,
} = {}): Promise<Course[]> {
  const live = 'c.published IS NOT NULL AND u.disabled_at IS NULL';
  const where = publishedOnly || (!all && !editorId) ? `WHERE ${live}` : all ? '' : `WHERE c.owner_id = $1 OR (${live})`;
  const params = !publishedOnly && !all && editorId ? [editorId] : [];
  const { rows } = await pool.query<CourseRow>(
    `SELECT * FROM (${SELECT_COURSE} ${where} ORDER BY c.created_at DESC LIMIT 1000) x
     ORDER BY x.created_at ASC`,
    params
  );
  return rows.map(rowToCourse);
}

/** The course an old site-wide link (`<site>/<slug>`) pointed at, or null. */
export async function getByLegacySlug(slug: string): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>(`${SELECT_COURSE} WHERE c.legacy_slug = $1`, [slug]);
  return rows[0] ? rowToCourse(rows[0]) : null;
}

/** All courses of the author with this username (null if there is no such author). */
export async function listByUsername(username: string): Promise<Course[] | null> {
  const { rows: who } = await pool.query('SELECT 1 FROM users WHERE username = $1 AND disabled_at IS NULL', [username]);
  if (!who.length) return null;
  const { rows } = await pool.query<CourseRow>(`${SELECT_COURSE} WHERE u.username = $1 ORDER BY c.created_at ASC`, [
    username,
  ]);
  return rows.map(rowToCourse);
}

/** The course at `<site>/<username>/<slug>`, or null. */
export async function getByPath(username: string, slug: string): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>(`${SELECT_COURSE} WHERE u.username = $1 AND c.slug = $2`, [
    username,
    slug,
  ]);
  return rows[0] ? rowToCourse(rows[0]) : null;
}

/**
 * One-off, at the switch to per-user addresses: remember every course's current site-wide
 * address so links already shared keep resolving, and give ownerless courses to the first
 * admin (a course needs an owner to have a `<username>/<slug>` address).
 */
export async function freezeLegacySlugs(): Promise<{ frozen: number; adopted: number }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rowCount: done } = await client.query(
      `INSERT INTO app_migrations (name) VALUES ('legacy-slugs') ON CONFLICT DO NOTHING`
    );
    if (!done) {
      await client.query('ROLLBACK');
      return { frozen: 0, adopted: 0 };
    }
    const frozen = await client.query('UPDATE courses SET legacy_slug = slug WHERE legacy_slug IS NULL AND slug IS NOT NULL');
    const adopted = await client.query(
      `UPDATE courses SET owner_id = (SELECT id FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1)
       WHERE owner_id IS NULL AND EXISTS (SELECT 1 FROM users WHERE role = 'admin')`
    );
    await client.query('COMMIT');
    return { frozen: frozen.rowCount ?? 0, adopted: adopted.rowCount ?? 0 };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => {});
    throw e;
  } finally {
    client.release();
  }
}

/** A short-address clash, surfaced to the client as 409 by the error middleware. */
const slugTaken = (slug: string) =>
  Object.assign(new Error(`You already have a walk at "${slug}" — pick another short name`), { status: 409 });

const isSlugClash = (e: unknown): boolean =>
  (e as { code?: string; constraint?: string })?.code === '23505' &&
  (e as { constraint?: string }).constraint === 'courses_owner_slug_idx';

/** A free short address: `base`, else `base-2`, `base-3`, … (`exceptId`'s own slug doesn't count).
 *  A long base is shortened to fit the suffix, so the candidates themselves are looked up
 *  (a `base-%` pattern would miss the shortened ones and hand out the same slug twice). */
async function freeSlug(base: string, ownerId: string | null, exceptId: string | null = null): Promise<string> {
  const candidate = (n: number) =>
    n === 1 ? base : `${base.slice(0, MAX_SLUG_LENGTH - 1 - String(n).length).replace(/-+$/, '')}-${n}`;
  for (let from = 1; from < 10_000; from += 200) {
    const batch = Array.from({ length: 200 }, (_, i) => candidate(from + i));
    const { rows } = await pool.query<{ slug: string }>(
      'SELECT slug FROM courses WHERE slug = ANY($1) AND id IS DISTINCT FROM $2 AND owner_id IS NOT DISTINCT FROM $3',
      [batch, exceptId, ownerId]
    );
    const taken = new Set(rows.map((r) => r.slug));
    const free = batch.find((s) => !taken.has(s));
    if (free) return free;
  }
  throw slugTaken(base);
}

/** Whether another of this owner's courses already uses `slug` (short names are per owner). */
async function slugInUse(slug: string, ownerId: string | null, exceptId: string | null): Promise<boolean> {
  const { rows } = await pool.query(
    'SELECT 1 FROM courses WHERE slug = $1 AND id IS DISTINCT FROM $2 AND owner_id IS NOT DISTINCT FROM $3',
    [slug, exceptId, ownerId]
  );
  return rows.length > 0;
}

/** Give every course that has no short address one, derived from its name (run at boot). */
export async function ensureSlugs(): Promise<number> {
  const { rows } = await pool.query<{ id: string; name: string; owner_id: string | null }>(
    'SELECT id, name, owner_id FROM courses WHERE slug IS NULL ORDER BY created_at ASC'
  );
  for (const r of rows) {
    await pool.query('UPDATE courses SET slug = $1 WHERE id = $2', [
      await freeSlug(slugify(r.name), r.owner_id, r.id),
      r.id,
    ]);
  }
  return rows.length;
}

export async function getCourse(id: string): Promise<Course | null> {
  const { rows } = await pool.query<CourseRow>(`${SELECT_COURSE} WHERE c.id = $1`, [id]);
  return rows[0] ? rowToCourse(rows[0]) : null;
}

export async function createCourse(
  input: CourseInput,
  ownerId: string | null = null
): Promise<Course> {
  if (input.slug && (await slugInUse(input.slug, ownerId, null))) throw slugTaken(input.slug);
  // An auto-derived address can still race another insert; retry with the next free one.
  for (let attempt = 0; ; attempt++) {
    const slug = input.slug ?? (await freeSlug(slugify(input.name), ownerId));
    try {
      const { rows } = await pool.query<CourseRow>(
        withOwner(`INSERT INTO courses
           (name, description, owner_id, show_start_wayfinding, eyes_up, zones, slug, image_url, idea, background_info, route)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`),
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
  if (input.slug) {
    const { rows: own } = await pool.query<{ owner_id: string | null }>('SELECT owner_id FROM courses WHERE id = $1', [id]);
    if (own[0] && (await slugInUse(input.slug, own[0].owner_id, id))) throw slugTaken(input.slug);
  }
  try {
    const { rows } = await pool.query<CourseRow>(
      withOwner(`UPDATE courses SET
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
       WHERE id = $7 RETURNING *`),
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
  const { rows } = await pool.query<{ legacy_slug: string | null }>(
    'DELETE FROM courses WHERE id = $1 RETURNING legacy_slug',
    [id]
  );
  // An old `/<slug>` link must not become someone's author page once its walk is gone.
  if (rows[0]?.legacy_slug) {
    await pool.query('INSERT INTO retired_usernames (username) VALUES ($1) ON CONFLICT DO NOTHING', [rows[0].legacy_slug]);
  }
  return rows.length > 0;
}

/** Whether an admin took this walk down (its author may not publish it again). */
export async function isModerated(id: string): Promise<boolean> {
  const { rows } = await pool.query('SELECT 1 FROM courses WHERE id = $1 AND moderated_at IS NOT NULL', [id]);
  return rows.length > 0;
}
