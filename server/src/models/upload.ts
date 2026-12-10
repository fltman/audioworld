import type { ClipKind } from '@audioworld/shared';
import { pool } from '../db/pool';

export interface UploadMeta {
  description?: string;
  kind?: ClipKind;
}

/** Metadata (description + kind) for the given filenames, keyed by filename. */
export async function metaFor(filenames: string[]): Promise<Map<string, UploadMeta>> {
  const map = new Map<string, UploadMeta>();
  if (filenames.length === 0) return map;
  const { rows } = await pool.query<{
    filename: string;
    description: string | null;
    kind: string | null;
  }>('SELECT filename, description, kind FROM uploads WHERE filename = ANY($1)', [filenames]);
  for (const r of rows) {
    const meta: UploadMeta = {};
    if (r.description) meta.description = r.description;
    if (r.kind === 'sfx' || r.kind === 'voice') meta.kind = r.kind;
    if (meta.description || meta.kind) map.set(r.filename, meta);
  }
  return map;
}

/** Set (or clear, with '') the description for a clip, preserving its kind. Upserts. */
export async function setDescription(filename: string, description: string): Promise<void> {
  await pool.query(
    `INSERT INTO uploads (filename, description) VALUES ($1, $2)
     ON CONFLICT (filename) DO UPDATE SET description = EXCLUDED.description`,
    [filename, description || null]
  );
}

/** Set both description and kind (used by generation + AI clip naming). Upserts. */
export async function setMeta(
  filename: string,
  description: string,
  kind: ClipKind | null
): Promise<void> {
  await pool.query(
    `INSERT INTO uploads (filename, description, kind) VALUES ($1, $2, $3)
     ON CONFLICT (filename) DO UPDATE SET description = EXCLUDED.description, kind = EXCLUDED.kind`,
    [filename, description || null, kind]
  );
}

/** Record who added a file (keeps an owner already set). Upserts the metadata row. */
export async function claim(filename: string, ownerId: string): Promise<void> {
  await pool.query(
    `INSERT INTO uploads (filename, owner_id) VALUES ($1, $2)
     ON CONFLICT (filename) DO UPDATE SET owner_id = COALESCE(uploads.owner_id, EXCLUDED.owner_id)`,
    [filename, ownerId]
  );
}

/** Keep a file out of the shared library (scout voice memos). */
export async function markPrivate(filename: string): Promise<void> {
  await pool.query(
    `INSERT INTO uploads (filename, private) VALUES ($1, true)
     ON CONFLICT (filename) DO UPDATE SET private = true`,
    [filename]
  );
}

/** Library visibility for one viewer. Admins see everything (null). Authors see their own
 *  files, clips an admin shared as starter sounds, and anything their own walks, guides or
 *  scout notes already use (so a clip that stops being shared doesn't vanish from them). */
export interface LibraryView {
  visible: (filename: string) => boolean;
  mine: (filename: string) => boolean;
  shared: (filename: string) => boolean;
}
export async function libraryViewFor(viewer: { id: string; role: string }): Promise<LibraryView> {
  const { rows } = await pool.query<{ filename: string; owner_id: string | null; shared: boolean; private: boolean }>(
    'SELECT filename, owner_id, shared, private FROM uploads'
  );
  const own = new Set<string>();
  const shared = new Set<string>();
  for (const r of rows) {
    if (r.owner_id === viewer.id) own.add(r.filename);
    if (r.shared && !r.private) shared.add(r.filename);
  }
  const isAdmin = viewer.role === 'admin';
  const used = isAdmin ? new Set<string>() : await filenamesUsedBy(viewer.id);
  return {
    visible: (f) => isAdmin || own.has(f) || shared.has(f) || used.has(f),
    mine: (f) => isAdmin || own.has(f),
    shared: (f) => shared.has(f),
  };
}

/** Filenames in /uploads that this user's walks (points, zones), guides or scout notes reference. */
async function filenamesUsedBy(ownerId: string): Promise<Set<string>> {
  const urls = new Set<string>();
  const { rows: points } = await pool.query<{ audio_url: string | null; config: Record<string, unknown> }>(
    'SELECT p.audio_url, p.config FROM audio_points p JOIN courses c ON c.id = p.course_id WHERE c.owner_id = $1',
    [ownerId]
  );
  for (const r of points) for (const u of pointClipUrls(r.audio_url, r.config ?? {})) urls.add(u);
  const { rows: courses } = await pool.query<{ zones: unknown }>('SELECT zones FROM courses WHERE owner_id = $1', [ownerId]);
  for (const c of courses) {
    if (!Array.isArray(c.zones)) continue;
    for (const z of c.zones) {
      const u = (z as { ambienceUrl?: unknown })?.ambienceUrl;
      if (typeof u === 'string') urls.add(u);
    }
  }
  const { rows: guides } = await pool.query<{ idle_sound_url: string | null }>(
    'SELECT idle_sound_url FROM characters WHERE owner_id = $1 AND idle_sound_url IS NOT NULL',
    [ownerId]
  );
  for (const g of guides) if (g.idle_sound_url) urls.add(g.idle_sound_url);
  const { rows: scouts } = await pool.query<{ waypoints: unknown }>('SELECT waypoints FROM scouts WHERE owner_id = $1', [ownerId]);
  for (const s of scouts) {
    if (!Array.isArray(s.waypoints)) continue;
    for (const w of s.waypoints) {
      const u = (w as { audioUrl?: unknown })?.audioUrl;
      if (typeof u === 'string') urls.add(u);
    }
  }
  const names = new Set<string>();
  for (const u of urls) if (u.startsWith('/uploads/')) names.add(u.slice('/uploads/'.length));
  return names;
}

/** Offer (or stop offering) a clip to every author. Private files can't be shared. */
export async function setShared(filename: string, shared: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO uploads (filename, shared) VALUES ($1, $2)
     ON CONFLICT (filename) DO UPDATE SET shared = EXCLUDED.shared AND NOT uploads.private`,
    [filename, shared]
  );
}

/** Mark voice memos uploaded from Scout before files could be private: files a scout set
 *  references that no walk or guide uses. Idempotent; runs at startup. */
export async function backfillPrivate(): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE uploads u SET private = true
      WHERE NOT u.private
        AND EXISTS (SELECT 1 FROM scouts s WHERE s.waypoints::text LIKE '%/uploads/' || u.filename || '"%')
        AND NOT EXISTS (SELECT 1 FROM audio_points p
                         WHERE p.audio_url LIKE '%/uploads/' || u.filename
                            OR p.config::text LIKE '%/uploads/' || u.filename || '"%')
        AND NOT EXISTS (SELECT 1 FROM courses c
                         WHERE c.zones::text LIKE '%/uploads/' || u.filename || '"%'
                            OR c.published::text LIKE '%/uploads/' || u.filename || '"%')
        AND NOT EXISTS (SELECT 1 FROM characters ch WHERE ch.idle_sound_url LIKE '%/uploads/' || u.filename)`
  );
  return rowCount ?? 0;
}

/** Owner of each of the given files (null = unknown/legacy), keyed by filename. */
export async function ownersOf(filenames: string[]): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  if (filenames.length === 0) return map;
  const { rows } = await pool.query<{ filename: string; owner_id: string | null }>(
    'SELECT filename, owner_id FROM uploads WHERE filename = ANY($1)',
    [filenames]
  );
  for (const r of rows) map.set(r.filename, r.owner_id);
  return map;
}

/** Delete a clip's metadata row (the on-disk file is removed by the route). */
export async function deleteMeta(filename: string): Promise<void> {
  await pool.query('DELETE FROM uploads WHERE filename = $1', [filename]);
}

/** All `/uploads/...` urls a point references: main audio + path-stop clips + variants. */
function pointClipUrls(audioUrl: string | null, config: Record<string, unknown>): Set<string> {
  const urls = new Set<string>();
  if (typeof audioUrl === 'string' && audioUrl.startsWith('/uploads/')) urls.add(audioUrl);
  const stops = config.stops;
  if (Array.isArray(stops)) {
    for (const s of stops) {
      const u = (s as { audio?: { url?: unknown } })?.audio?.url;
      if (typeof u === 'string' && u.startsWith('/uploads/')) urls.add(u);
    }
  }
  const variants = config.audioVariants;
  if (Array.isArray(variants)) {
    for (const v of variants) {
      const u = (v as { url?: unknown })?.url;
      if (typeof u === 'string' && u.startsWith('/uploads/')) urls.add(u);
    }
  }
  return urls;
}

/** How many points (each counted once per distinct clip) and zone backgrounds reference each clip url. */
export async function clipUsageCounts(): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  const { rows } = await pool.query<{ audio_url: string | null; config: Record<string, unknown> }>(
    'SELECT audio_url, config FROM audio_points'
  );
  for (const r of rows) {
    for (const u of pointClipUrls(r.audio_url, r.config ?? {})) {
      counts.set(u, (counts.get(u) ?? 0) + 1);
    }
  }
  // A scout note's voice memo counts too, so it isn't offered up for deletion.
  const { rows: scouts } = await pool.query<{ waypoints: unknown }>('SELECT waypoints FROM scouts');
  for (const s of scouts) {
    if (!Array.isArray(s.waypoints)) continue;
    for (const w of s.waypoints) {
      const u = (w as { audioUrl?: unknown })?.audioUrl;
      if (typeof u === 'string' && u.startsWith('/uploads/')) counts.set(u, (counts.get(u) ?? 0) + 1);
    }
  }
  // Zone background loops too, so the library never offers one up as unused.
  const { rows: courses } = await pool.query<{ zones: unknown }>('SELECT zones FROM courses');
  for (const c of courses) {
    if (!Array.isArray(c.zones)) continue;
    for (const zone of c.zones) {
      const u = (zone as { ambienceUrl?: unknown })?.ambienceUrl;
      if (typeof u === 'string' && u) counts.set(u, (counts.get(u) ?? 0) + 1);
    }
  }
  return counts;
}

/** Rewrite every reference to clip `from` → `to` across points (main audio, stops,
 *  variants), guide idle sounds and zone ambience. Returns the number of points changed. */
export async function replaceClipUrl(from: string, to: string, ownerId: string | null): Promise<number> {
  // ownerId: limit the rewrite to that user's courses and guides (null = everywhere, admins).
  const mine = ownerId != null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: pts } = await client.query<{
      id: string;
      audio_url: string | null;
      config: Record<string, unknown>;
    }>(
      mine
        ? 'SELECT p.id, p.audio_url, p.config FROM audio_points p JOIN courses c ON c.id = p.course_id WHERE c.owner_id = $1'
        : 'SELECT id, audio_url, config FROM audio_points',
      mine ? [ownerId] : []
    );
    let changed = 0;
    for (const p of pts) {
      let touched = false;
      let audioUrl = p.audio_url;
      if (audioUrl === from) {
        audioUrl = to;
        touched = true;
      }
      const config = p.config ?? {};
      const stops = config.stops;
      if (Array.isArray(stops)) {
        for (const s of stops) {
          const a = (s as { audio?: { url?: unknown } })?.audio;
          if (a && a.url === from) {
            (a as { url: string }).url = to;
            touched = true;
          }
        }
      }
      const variants = config.audioVariants;
      if (Array.isArray(variants)) {
        for (const v of variants) {
          if ((v as { url?: unknown })?.url === from) {
            (v as { url: string }).url = to;
            touched = true;
          }
        }
      }
      if (touched) {
        await client.query(
          'UPDATE audio_points SET audio_url = $1, config = $2, updated_at = now() WHERE id = $3',
          [audioUrl, JSON.stringify(config), p.id]
        );
        changed++;
      }
    }

    await client.query(
      mine
        ? 'UPDATE characters SET idle_sound_url = $1, updated_at = now() WHERE idle_sound_url = $2 AND owner_id = $3'
        : 'UPDATE characters SET idle_sound_url = $1, updated_at = now() WHERE idle_sound_url = $2',
      mine ? [to, from, ownerId] : [to, from]
    );

    const { rows: courses } = await client.query<{ id: string; zones: unknown }>(
      mine ? 'SELECT id, zones FROM courses WHERE owner_id = $1' : 'SELECT id, zones FROM courses',
      mine ? [ownerId] : []
    );
    for (const c of courses) {
      if (!Array.isArray(c.zones)) continue;
      let z = false;
      for (const zone of c.zones) {
        if ((zone as { ambienceUrl?: unknown })?.ambienceUrl === from) {
          (zone as { ambienceUrl: string }).ambienceUrl = to;
          z = true;
        }
      }
      if (z) {
        await client.query('UPDATE courses SET zones = $1, updated_at = now() WHERE id = $2', [
          JSON.stringify(c.zones),
          c.id,
        ]);
      }
    }

    await client.query('COMMIT');
    return changed;
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
}

/** True if anything still points at this clip: a point (audio, stops, variants), a zone,
 *  a guide's idle sound or a published snapshot. Filenames are unique, so a text match on
 *  the JSON is exact enough. Used before deleting a file an author replaced only in their
 *  own walks — someone else's walk may still play it. */
export async function isClipReferenced(url: string): Promise<boolean> {
  const { rows } = await pool.query<{ used: boolean }>(
    // `%<url>` also catches an absolute link to the same file (https://<site>/uploads/…).
    `SELECT EXISTS (SELECT 1 FROM audio_points WHERE audio_url LIKE $1 OR config::text LIKE $2)
         OR EXISTS (SELECT 1 FROM courses WHERE image_url LIKE $1 OR zones::text LIKE $2 OR published::text LIKE $2)
         OR EXISTS (SELECT 1 FROM characters WHERE idle_sound_url LIKE $1)
         OR EXISTS (SELECT 1 FROM scouts WHERE waypoints::text LIKE $2) AS used`,
    [`%${likeEscape(url)}`, `%${likeEscape(url)}"%`]
  );
  return rows[0].used;
}

/**
 * Give files from before uploads had owners (owner_id was added 2026-12-08) an owner where
 * it's unambiguous: the one author whose walks (points, zones, cover, published version) or
 * guides use the file. Files used by several authors, or by nobody, stay admin-only.
 * Idempotent; runs at startup and only looks at ownerless files. Returns how many it claimed.
 */
export async function backfillOwners(filenames: string[]): Promise<number> {
  // A one-off migration, not a standing rule: if it ran on every boot, an author could take
  // over any ownerless file just by referencing it in a walk and waiting for a restart.
  const done = await pool.query(`SELECT 1 FROM app_migrations WHERE name = 'upload-owners'`);
  if (done.rowCount) return 0;
  const owners = await ownersOf(filenames);
  let claimed = 0;
  for (const f of filenames) {
    if (owners.get(f)) continue;
    const url = `/uploads/${f}`;
    const like = `%${likeEscape(url)}"%`;
    const col = `%${likeEscape(url)}`;
    const { rows } = await pool.query<{ owner_id: string }>(
      `SELECT DISTINCT c.owner_id FROM audio_points p JOIN courses c ON c.id = p.course_id
         WHERE c.owner_id IS NOT NULL AND (p.audio_url LIKE $2 OR p.config::text LIKE $1)
       UNION
       SELECT owner_id FROM courses
         WHERE owner_id IS NOT NULL AND (image_url LIKE $2 OR zones::text LIKE $1 OR published::text LIKE $1)
       UNION
       SELECT owner_id FROM characters WHERE owner_id IS NOT NULL AND idle_sound_url LIKE $2`,
      [like, col]
    );
    if (rows.length === 1) {
      await claim(f, rows[0].owner_id);
      claimed++;
    }
  }
  await pool.query(`INSERT INTO app_migrations (name) VALUES ('upload-owners') ON CONFLICT DO NOTHING`);
  return claimed;
}

/** True if a published walk still plays this clip (its frozen snapshot references it). */
export async function isClipPublished(url: string): Promise<boolean> {
  const { rows } = await pool.query<{ used: boolean }>(
    'SELECT EXISTS (SELECT 1 FROM courses WHERE published::text LIKE $1) AS used',
    [`%${likeEscape(url)}"%`]
  );
  return rows[0].used;
}

/** Escape LIKE's wildcards (and the escape char) so a filename matches literally. */
function likeEscape(s: string): string {
  return s.replace(/[\\%_]/g, '\\$&');
}
