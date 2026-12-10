import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type {
  AcousticZone,
  AudioPoint,
  Course,
  CourseBundle,
  CourseBundleAsset,
} from '@audioworld/shared';
import { UPLOAD_DIR } from '../env';

const UPLOADS_PREFIX = '/uploads/';

const MIME_BY_EXT: Record<string, string> = {
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.mp4': 'audio/mp4',
  '.aac': 'audio/aac',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.webm': 'audio/webm',
  '.flac': 'audio/flac',
  // The course's cover image travels in the bundle too.
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};
const EXT_BY_MIME: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/webm': '.webm',
  'audio/flac': '.flac',
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const mimeForFile = (filename: string): string =>
  MIME_BY_EXT[extname(filename).toLowerCase()] ?? 'audio/mpeg';

/** A safe file extension for an imported asset — from its mime, else its own name. */
export function extForAsset(asset: CourseBundleAsset): string {
  const own = extname(asset.filename).toLowerCase();
  return EXT_BY_MIME[asset.mime] ?? (Object.hasOwn(MIME_BY_EXT, own) ? own : '.mp3');
}

/** Every distinct `/uploads/...` clip a course references (points, localized variants,
 *  path stops, zones). */
export function collectAssetUrls(points: AudioPoint[], zones: AcousticZone[]): string[] {
  const urls = new Set<string>();
  const add = (u: string | undefined): void => {
    if (u && u.startsWith(UPLOADS_PREFIX)) urls.add(u);
  };
  const addClip = (audio: { url: string; variants?: { url: string }[] } | undefined): void => {
    if (!audio) return;
    add(audio.url);
    if (audio.variants) for (const v of audio.variants) add(v.url);
  };
  for (const p of points) {
    addClip(p.audio);
    if ((p.type === 'path' || p.type === 'path_triggered') && p.stops) {
      for (const s of p.stops) addClip(s.audio);
    }
  }
  for (const z of zones) add(z.ambienceUrl);
  return [...urls];
}

/**
 * Read a `/uploads/...` clip off disk for bundling. Guarded to a bare filename that
 * resolves to a real file inside UPLOAD_DIR, so a crafted url can't read outside it.
 * Returns null for anything missing or suspicious (skip, don't fail the whole export).
 */
function readAsset(url: string): CourseBundleAsset | null {
  const filename = url.slice(UPLOADS_PREFIX.length);
  if (basename(filename) !== filename) return null; // rejects '..', subpaths
  const full = join(UPLOAD_DIR, filename);
  if (!existsSync(full) || !statSync(full).isFile()) return null;
  return {
    url,
    filename,
    mime: mimeForFile(filename),
    data: readFileSync(full).toString('base64'),
  };
}

/** What one bundle may hold — export refuses past it, import accepts up to it, so anything
 *  exported can be imported again. Also keeps one export from exhausting server memory. */
export const BUNDLE_MAX_POINTS = 500;
export const BUNDLE_MAX_ASSETS = 500;
export const BUNDLE_MAX_AUDIO_BYTES = 100 * 1024 * 1024;
export const BUNDLE_MAX_ASSET_BYTES = 25 * 1024 * 1024;

/** Thrown when a course is too big to export as one file (413, a clear message). */
export class BundleTooLargeError extends Error {
  readonly status = 413;
}

/** Size on disk of a `/uploads/...` file, or 0 when missing/suspicious (it's skipped then). */
function assetSize(url: string): number {
  const filename = url.slice(UPLOADS_PREFIX.length);
  if (basename(filename) !== filename) return 0;
  const full = join(UPLOAD_DIR, filename);
  try {
    const st = statSync(full);
    return st.isFile() ? st.size : 0;
  } catch {
    return 0;
  }
}

/** The `/uploads/...` urls among these whose file is gone (e.g. a clip deleted from the
 *  library) — publishing them would give listeners silence. */
export function missingUploads(urls: string[]): string[] {
  return [...new Set(urls)].filter((u) => u.startsWith(UPLOADS_PREFIX) && assetSize(u) === 0);
}

/** Build a self-contained bundle for a course + its points (reads asset files). */
export function buildBundle(course: Course, points: AudioPoint[]): CourseBundle {
  const zones = course.zones ?? [];
  const urls = [
    ...new Set([...collectAssetUrls(points, zones), ...(course.imageUrl ? [course.imageUrl] : [])]),
  ].filter((u) => u.startsWith(UPLOADS_PREFIX));
  // Check the limits from file sizes before reading anything into memory.
  if (points.length > BUNDLE_MAX_POINTS) {
    throw new BundleTooLargeError(`This walk has ${points.length} points; an export holds at most ${BUNDLE_MAX_POINTS}.`);
  }
  if (urls.length > BUNDLE_MAX_ASSETS) {
    throw new BundleTooLargeError(`This walk uses ${urls.length} files; an export holds at most ${BUNDLE_MAX_ASSETS}.`);
  }
  let bytes = 0;
  for (const u of urls) {
    const size = assetSize(u);
    if (size > BUNDLE_MAX_ASSET_BYTES) {
      throw new BundleTooLargeError(
        `${u.slice(UPLOADS_PREFIX.length)} is ${Math.round(size / 1048576)} MB; an export takes files up to ${BUNDLE_MAX_ASSET_BYTES / 1048576} MB.`
      );
    }
    bytes += size;
  }
  if (bytes > BUNDLE_MAX_AUDIO_BYTES) {
    throw new BundleTooLargeError(
      `This walk's sound files total ${Math.round(bytes / 1048576)} MB; an export holds at most ${BUNDLE_MAX_AUDIO_BYTES / 1048576} MB.`
    );
  }
  const assets = urls.map(readAsset).filter((a): a is CourseBundleAsset => a !== null);
  return {
    format: 'audioworld-course',
    version: 1,
    exportedAt: new Date().toISOString(),
    course: {
      name: course.name,
      description: course.description,
      imageUrl: course.imageUrl,
      idea: course.idea,
      backgroundInfo: course.backgroundInfo,
      showStartWayfinding: course.showStartWayfinding,
      eyesUp: course.eyesUp,
      zones,
      route: course.route,
    },
    points,
    assets,
  };
}

/** Rewrite every audio url in a point through the old→new asset map (for import). */
export function rewritePointUrls(point: AudioPoint, map: Map<string, string>): AudioPoint {
  const remap = (u: string): string => map.get(u) ?? u;
  const remapClip = <T extends { url: string; variants?: { url: string }[] }>(audio: T): T => ({
    ...audio,
    url: remap(audio.url),
    ...(audio.variants
      ? { variants: audio.variants.map((v) => ({ ...v, url: remap(v.url) })) }
      : {}),
  });
  const next: AudioPoint = { ...point, audio: remapClip(point.audio) };
  if ((next.type === 'path' || next.type === 'path_triggered') && next.stops) {
    next.stops = next.stops.map((s) => (s.audio ? { ...s, audio: remapClip(s.audio) } : s));
  }
  return next;
}

/** Rewrite zone ambience urls through the old→new asset map (for import). */
export function rewriteZoneUrls(zones: AcousticZone[], map: Map<string, string>): AcousticZone[] {
  return zones.map((z) =>
    z.ambienceUrl ? { ...z, ambienceUrl: map.get(z.ambienceUrl) ?? z.ambienceUrl } : z
  );
}
