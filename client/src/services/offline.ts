import type { AcousticZone, AudioPoint, AudioSource, Course } from '@audioworld/shared';
import { clipUrls, courseBounds } from '@audioworld/shared';
import { API_URL, absoluteAudioUrl } from '../api';

/**
 * Offline course packs. The page precaches a walk's audio clips + the OpenStreetMap
 * tiles covering its footprint into a per-course Cache, and the service worker
 * (public/sw.js) serves them cache-first. You download at the trailhead with signal,
 * then keep hearing sources and seeing the map through a dead zone.
 */

const PACK_VERSION = 'v1';
const TILE_HOST = 'https://tile.openstreetmap.org';
// z15 is the coarse floor (always cached so the map is never blank); z16 adds street
// detail only when it fits under the cap. The cap keeps us polite to OSM's tile
// usage policy and bounds device storage.
const ZOOMS = [15, 16] as const;
const MAX_TILES = 320;
const TILE_MARGIN = 1; // one extra tile ring so the map isn't cut off at the edges
const TILE_BATCH = 6; // small concurrency — don't hammer the tile server

const cacheName = (courseId: string): string => `aw-pack-${PACK_VERSION}-${courseId}`;
const markerKey = (courseId: string): string => `aw-pack:${courseId}`;
/** The app itself (index.html + its hashed JS/CSS), refreshed on every download so a
 *  walk saved for offline can also be opened with no connection. Shared by all walks. */
const SHELL_CACHE = 'aw-shell';

/** Save the page the listener is running now, so it reopens offline. Best-effort. */
async function cacheShell(): Promise<void> {
  const origin = location.origin;
  const urls = new Set<string>([`${origin}/`, `${origin}/manifest.webmanifest`, `${origin}/icon.svg`]);
  for (const e of performance.getEntriesByType('resource')) {
    try {
      const u = new URL(e.name);
      if (u.origin === origin && u.pathname.startsWith('/assets/')) urls.add(u.href);
    } catch {
      /* not a URL */
    }
  }
  for (const el of document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>('script[src], link[rel="stylesheet"][href], link[rel="modulepreload"][href]')) {
    const href = 'src' in el && el.src ? el.src : (el as HTMLLinkElement).href;
    try {
      const u = new URL(href, origin);
      if (u.origin === origin && u.pathname.startsWith('/assets/')) urls.add(u.href);
    } catch {
      /* skip */
    }
  }
  // Only the current build: old hashed files would just pile up.
  await caches.delete(SHELL_CACHE).catch(() => false);
  const cache = await caches.open(SHELL_CACHE);
  await Promise.all(
    [...urls].map(async (u) => {
      try {
        const r = await fetch(u, { cache: 'no-cache' });
        if (r.ok) await cache.put(u, r);
      } catch {
        /* skip */
      }
    })
  );
}

export interface PackMeta {
  at: number;
  tiles: number;
  audio: number;
  /** True if the footprint was too big for full z16 detail (coarser map only). */
  capped: boolean;
  /** Clips that failed to download — the pack is incomplete when > 0. */
  missing?: number;
  /** The published version the pack was made from; a republish makes it stale. */
  publishedAt?: string | null;
}

/** Whether a saved pack covers this published version in full. */
export function packIsCurrent(meta: PackMeta, publishedAt: string | null | undefined): boolean {
  return !meta.missing && meta.publishedAt !== undefined && meta.publishedAt === (publishedAt ?? null);
}

export interface PackProgress {
  done: number;
  total: number;
}

/** Offline packs need both the Cache API and a controlling service worker. */
export function offlineSupported(): boolean {
  return typeof caches !== 'undefined' && 'serviceWorker' in navigator;
}

/** Metadata for a downloaded pack, or null if this course isn't downloaded. */
export function packMeta(courseId: string): PackMeta | null {
  try {
    const raw = localStorage.getItem(markerKey(courseId));
    return raw ? (JSON.parse(raw) as PackMeta) : null;
  } catch {
    return null;
  }
}

// --- URL collection --------------------------------------------------------

/** Every audio clip a course plays — incl. localized variants so offline works in any
 *  language: point clips, path-stop clips, zone ambience. */
function audioUrlsOf(points: AudioPoint[], zones: AcousticZone[]): string[] {
  const urls = new Set<string>();
  const addClip = (audio: AudioSource): void => {
    // Skip empty urls (a not-yet-voiced point) so we don't fetch '' (→ the SPA HTML).
    for (const u of clipUrls(audio)) if (u.trim()) urls.add(absoluteAudioUrl(u));
  };
  for (const p of points) {
    addClip(p.audio);
    if ((p.type === 'path' || p.type === 'path_triggered') && p.stops) {
      for (const s of p.stops) if (s.audio) addClip(s.audio);
    }
  }
  for (const z of zones) if (z.ambienceUrl) urls.add(absoluteAudioUrl(z.ambienceUrl));
  return [...urls];
}

// Slippy-map tile coordinates (Web Mercator).
const lon2tile = (lng: number, z: number): number =>
  Math.floor(((lng + 180) / 360) * 2 ** z);
const lat2tile = (lat: number, z: number): number => {
  const r = (lat * Math.PI) / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

function tilesForZoom(
  b: { minLat: number; minLng: number; maxLat: number; maxLng: number },
  z: number
): string[] {
  const max = 2 ** z - 1;
  const clamp = (v: number): number => Math.max(0, Math.min(max, v));
  const x0 = clamp(lon2tile(b.minLng, z) - TILE_MARGIN);
  const x1 = clamp(lon2tile(b.maxLng, z) + TILE_MARGIN);
  const y0 = clamp(lat2tile(b.maxLat, z) - TILE_MARGIN); // north = smaller y
  const y1 = clamp(lat2tile(b.minLat, z) + TILE_MARGIN);
  const urls: string[] = [];
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) urls.push(`${TILE_HOST}/${z}/${x}/${y}.png`);
  }
  return urls;
}

/** Tile URLs for a footprint: coarse floor always, finer zoom only if it fits the cap. */
function collectTiles(b: {
  minLat: number;
  minLng: number;
  maxLat: number;
  maxLng: number;
}): { tiles: string[]; capped: boolean } {
  const out: string[] = [];
  let capped = false;
  for (const z of ZOOMS) {
    const tz = tilesForZoom(b, z);
    if (out.length + tz.length > MAX_TILES) {
      capped = true;
      break; // adding this (finer) zoom would blow the cap — stop at the coarser floor
    }
    out.push(...tz);
  }
  if (out.length === 0) {
    // Even the coarsest zoom alone exceeds the cap (a huge course) — take a slice.
    out.push(...tilesForZoom(b, ZOOMS[0]).slice(0, MAX_TILES));
    capped = true;
  }
  return { tiles: out, capped };
}

/** A rough count of what a download would fetch, for the pre-download prompt. */
export function packEstimate(
  points: AudioPoint[],
  zones: AcousticZone[]
): { audio: number; tiles: number } {
  const b = courseBounds(points);
  return {
    audio: audioUrlsOf(points, zones).length,
    tiles: b ? collectTiles(b).tiles.length : 0,
  };
}

// --- Download / remove ------------------------------------------------------

async function inBatches<T>(
  items: T[],
  size: number,
  fn: (item: T) => Promise<void>
): Promise<void> {
  for (let i = 0; i < items.length; i += size) {
    await Promise.all(items.slice(i, i + size).map(fn));
  }
}

/**
 * Fetch and cache a course's audio + tiles. Audio is fetched CORS-readable (the app
 * decodes the bytes via decodeAudioData, so an opaque response would be useless);
 * tiles are fetched no-cors (opaque is fine for an <img>). Individual failures are
 * swallowed so one dead clip or tile can't abort the whole pack.
 */
export async function downloadPack(
  course: Course,
  points: AudioPoint[],
  onProgress?: (p: PackProgress) => void
): Promise<PackMeta> {
  if (!offlineSupported()) throw new Error('Offline is not available in this browser');
  const courseId = course.id;
  const zones: AcousticZone[] = course.zones ?? [];
  const route = course.route;
  const publishedAt = course.publishedAt;
  // Fill a fresh side cache and only swap it in once complete: an update in weak signal
  // must not leave the listener with neither the old copy nor the new one. Starting
  // clean also drops an older version's clips (upload names are unique, they'd pile up).
  const tmpName = `${cacheName(courseId)}-tmp`;
  await caches.delete(tmpName).catch(() => false);

  // The map covers the planned route too, where it runs past the points.
  const b = courseBounds(points);
  if (b) {
    for (const c of route ?? []) {
      b.minLat = Math.min(b.minLat, c.lat);
      b.maxLat = Math.max(b.maxLat, c.lat);
      b.minLng = Math.min(b.minLng, c.lng);
      b.maxLng = Math.max(b.maxLng, c.lng);
    }
  }
  const audio = audioUrlsOf(points, zones);
  const { tiles, capped } = b ? collectTiles(b) : { tiles: [], capped: false };
  const cache = await caches.open(tmpName);

  const total = audio.length + tiles.length;
  let done = 0;
  const bump = (): void => {
    done += 1;
    onProgress?.({ done, total });
  };

  // The walk itself, so the start page opens in a dead zone too (the service worker serves
  // it when the network fails). Best-effort: the clips matter more.
  const walkUrls = [`${API_URL}/api/courses/${courseId}/published`];
  // Its share address too (`/<user>/<slug>` resolves through these), so the link opens offline.
  if (course.slug) {
    const slug = encodeURIComponent(course.slug);
    walkUrls.push(
      course.ownerUsername
        ? `${API_URL}/api/courses/by-path/${encodeURIComponent(course.ownerUsername)}/${slug}`
        : `${API_URL}/api/courses/by-slug/${slug}`
    );
  }
  for (const walkUrl of walkUrls) {
    try {
      const r = await fetch(walkUrl);
      if (r.ok) await cache.put(walkUrl, r);
    } catch {
      /* the start page then needs a connection */
    }
  }
  await cacheShell().catch(() => {});

  let missing = 0;
  for (const u of audio) {
    try {
      const r = await fetch(u);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      await cache.put(u, r);
    } catch {
      missing += 1; // keep going, but don't claim the pack is complete
    }
    bump();
  }

  await inBatches(tiles, TILE_BATCH, async (u) => {
    try {
      await cache.put(u, await fetch(u, { mode: 'no-cors' }));
    } catch {
      /* skip a tile that won't load */
    }
    bump();
  });

  // Swap the finished copy in.
  await caches.delete(cacheName(courseId)).catch(() => false);
  const final = await caches.open(cacheName(courseId));
  for (const req of await cache.keys()) {
    const r = await cache.match(req);
    if (r) await final.put(req, r);
  }
  await caches.delete(tmpName).catch(() => false);

  const meta: PackMeta = {
    at: Date.now(),
    tiles: tiles.length,
    audio: audio.length - missing,
    capped,
    missing,
    publishedAt: publishedAt ?? null,
  };
  try {
    localStorage.setItem(markerKey(courseId), JSON.stringify(meta));
  } catch {
    /* private mode — the cache still works this session */
  }
  return meta;
}

/** Delete a course's downloaded pack. */
export async function removePack(courseId: string): Promise<void> {
  try {
    await caches.delete(cacheName(courseId));
    await caches.delete(`${cacheName(courseId)}-tmp`);
  } finally {
    localStorage.removeItem(markerKey(courseId));
  }
}
