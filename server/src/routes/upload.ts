import { randomUUID } from 'node:crypto';
import { existsSync, readdirSync, statSync, unlinkSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Router } from 'express';
import multer from 'multer';
import type { UploadListItem, UploadResult } from '@audioworld/shared';
import { UPLOAD_DIR } from '../env';
import { requireRole, type AuthUser, type AuthedRequest } from '../lib/auth';
import { asyncHandler } from '../lib/http';
import { StorageFullError, assertRoom } from '../lib/storage';
import { claim, clipUsageCounts, deleteMeta, isClipPublished, libraryViewFor, isClipReferenced, markPrivate, metaFor, ownersOf, replaceClipUrl, setDescription, setShared } from '../models/upload';

export const uploadRouter = Router();

/**
 * Authors see their own clips plus starter clips an admin shared; only whoever added a file
 * (or an admin) may rename,
 * replace or delete it — one author can't break another author's walks. Files from before
 * ownership was recorded have no owner: admins only.
 */
async function mayModify(user: AuthUser | undefined, filename: string): Promise<boolean> {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const owner = (await ownersOf([filename])).get(filename) ?? null;
  return owner != null && owner === user.id;
}
const notYours = (res: import('express').Response) =>
  res.status(403).json({ success: false, error: 'Only whoever added this clip (or an admin) can change it' });

// Only authors may upload audio.
uploadRouter.use(requireRole('superuser', 'admin'));

// Map the (client-declared) audio mimetype to a SAFE, server-chosen extension. The
// stored extension must never come from the client's filename: express.static derives
// the response Content-Type from the extension, so a client-controlled ".html"/".svg"
// would be served as text/html on the same origin as the app → stored XSS. Any audio
// type we don't recognize falls back to ".bin" (served as octet-stream, never executed).
const AUDIO_EXT_BY_MIME: Record<string, string> = {
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/x-aac': '.aac',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/wave': '.wav',
  'audio/ogg': '.ogg',
  'audio/opus': '.opus',
  'audio/webm': '.webm',
  'audio/flac': '.flac',
  'audio/x-flac': '.flac',
};
const safeAudioExt = (mimetype: string): string =>
  AUDIO_EXT_BY_MIME[mimetype.toLowerCase()] ?? '.bin';

// Same rationale for images (POI photos): server-chosen extension from a mime allowlist,
// so a crafted upload can never be served as an executable/HTML type on our origin.
const IMAGE_EXT_BY_MIME: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/heic': '.heic',
  'image/heif': '.heif',
};
const safeImageExt = (mimetype: string): string =>
  IMAGE_EXT_BY_MIME[mimetype.toLowerCase()] ?? '.bin';

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  // Never trust the client's filename/extension — derive it from the validated type.
  filename: (_req, file, cb) => cb(null, randomUUID() + safeAudioExt(file.mimetype)),
});

const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024, files: 1, fields: 5, fieldSize: 10_000, parts: 6 },
  fileFilter: (_req, file, cb) => {
    if (file.mimetype.startsWith('audio/')) cb(null, true);
    else cb(new Error('Only audio files are allowed'));
  },
});

const imageStorage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => cb(null, randomUUID() + safeImageExt(file.mimetype)),
});
const imageUpload = multer({
  storage: imageStorage,
  limits: { fileSize: 15 * 1024 * 1024, files: 1, fields: 5, fieldSize: 10_000, parts: 6 },
  fileFilter: (_req, file, cb) => {
    if (Object.prototype.hasOwnProperty.call(IMAGE_EXT_BY_MIME, file.mimetype.toLowerCase())) {
      cb(null, true);
    } else cb(new Error('Only JPEG, PNG, WebP, GIF or HEIC images are allowed'));
  },
});

/** The shared sound library is audio; images (scout photos, covers of unpublished walks)
 *  are the uploader's own and only listed to admins. */
const LIBRARY_AUDIO = /\.(mp3|wav|m4a|aac|ogg|oga|opus|webm|flac|bin)$/i; // .bin: audio of an unrecognised type

// List previously uploaded audio, newest first, with any author-set descriptions.
uploadRouter.get(
  '/',
  asyncHandler(async (req: AuthedRequest, res) => {
    const audioOnly = req.user?.role !== 'admin';
    const view = await libraryViewFor(req.user!);
    const files = !existsSync(UPLOAD_DIR)
      ? []
      : readdirSync(UPLOAD_DIR)
          .filter((filename) => (!audioOnly || LIBRARY_AUDIO.test(filename)) && view.visible(filename))
          .map((filename) => ({ filename, stat: statSync(join(UPLOAD_DIR, filename)) }))
          .filter(({ stat }) => stat.isFile())
          .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
    const meta = await metaFor(files.map((f) => f.filename));
    const usage = await clipUsageCounts();
    const data: UploadListItem[] = files.map(({ filename, stat }) => ({
      url: `/uploads/${filename}`,
      filename,
      size: stat.size,
      description: meta.get(filename)?.description,
      kind: meta.get(filename)?.kind,
      usedBy: usage.get(`/uploads/${filename}`) ?? 0,
      mine: view.mine(filename),
      shared: view.shared(filename),
    }));
    res.json({ success: true, data });
  })
);

// Set/clear a clip's library description. Guarded to real files in UPLOAD_DIR so a
// crafted :filename can't write a row for (or read) anything outside the upload dir.
uploadRouter.patch(
  '/:filename',
  asyncHandler(async (req: AuthedRequest, res) => {
    const { filename } = req.params;
    // Must be a bare filename pointing at a real FILE in UPLOAD_DIR — this rejects
    // '.', '..' and subdirectory names (which existsSync alone would accept).
    const full = join(UPLOAD_DIR, filename);
    if (basename(filename) !== filename || !existsSync(full) || !statSync(full).isFile()) {
      res.status(404).json({ success: false, error: 'Unknown upload' });
      return;
    }
    if (!(await mayModify(req.user, filename))) return void notYours(res);
    const body = (req.body ?? {}) as { description?: unknown; shared?: unknown };
    // Sharing a clip with every author is an admin decision (the starter library).
    if (typeof body.shared === 'boolean') {
      if (req.user?.role !== 'admin') {
        res.status(403).json({ success: false, error: 'Only an admin can share clips with all authors' });
        return;
      }
      await setShared(filename, body.shared);
      if (body.description === undefined) {
        res.json({ success: true, data: { filename, shared: body.shared } });
        return;
      }
    }
    const raw = body.description;
    const description = typeof raw === 'string' ? raw.trim().slice(0, 200) : '';
    await setDescription(filename, description);
    res.json({ success: true, data: { filename, description } });
  })
);

/** Bare-filename → its path in UPLOAD_DIR, or null if it isn't a real file there. */
function resolveUpload(filename: string): string | null {
  const full = join(UPLOAD_DIR, filename);
  if (basename(filename) !== filename || !existsSync(full) || !statSync(full).isFile()) return null;
  return full;
}

// Swap every reference to one clip for another across points, guides and zones — used
// when deleting a clip that's still in use. Both are bare filenames in UPLOAD_DIR.
uploadRouter.post(
  '/replace',
  asyncHandler(async (req: AuthedRequest, res) => {
    const b = (req.body ?? {}) as { from?: unknown; to?: unknown; deleteFrom?: unknown };
    if (typeof b.from !== 'string' || typeof b.to !== 'string') {
      res.status(400).json({ success: false, error: 'from and to filenames are required' });
      return;
    }
    if (!resolveUpload(b.to)) {
      res.status(404).json({ success: false, error: 'Replacement clip not found' });
      return;
    }
    // An admin swaps the clip everywhere; an author only in their own walks and guides.
    // Check the right to delete BEFORE rewriting anything, so a refusal changes nothing.
    const user = req.user!;
    const full = b.deleteFrom === true ? resolveUpload(b.from) : null;
    if (full && !(await mayModify(user, b.from))) return void notYours(res);
    const fromUrl = `/uploads/${b.from}`;
    const changed = await replaceClipUrl(fromUrl, `/uploads/${b.to}`, user.role === 'admin' ? null : user.id);
    // Delete the old file only when nothing else plays it any more: another author's walk,
    // a published version or a guide may still use it, and those weren't rewritten.
    let deleted = false;
    if (full && !(await isClipReferenced(fromUrl))) {
      unlinkSync(full);
      await deleteMeta(b.from);
      deleted = true;
    }
    res.json({ success: true, data: { changed, deleted } });
  })
);

// Delete a clip (file + metadata) that nothing uses any more. A clip still in a walk, zone,
// cover or guide (anyone's) is refused — use /replace to reassign it first.
uploadRouter.delete(
  '/:filename',
  asyncHandler(async (req: AuthedRequest, res) => {
    const { filename } = req.params;
    const full = resolveUpload(filename);
    if (!full) {
      res.status(404).json({ success: false, error: 'Unknown upload' });
      return;
    }
    if (!(await mayModify(req.user, filename))) return void notYours(res);
    // Deleting it would silence a live walk: listeners play the published snapshot.
    if (await isClipPublished(`/uploads/${filename}`)) {
      res.status(409).json({
        success: false,
        error: 'A published walk still plays this clip. Replace it there and publish again first.',
      });
      return;
    }
    // A draft (possibly another author's) still using it would go silent on its next publish.
    if (await isClipReferenced(`/uploads/${filename}`)) {
      res.status(409).json({
        success: false,
        error: 'A walk, zone, guide or scout note still uses this clip. Replace it with another clip, or delete the scout note first.',
      });
      return;
    }
    unlinkSync(full);
    await deleteMeta(filename);
    res.json({ success: true, data: { filename } });
  })
);

uploadRouter.post('/', (req, res) => {
  upload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      res.status(400).json({ success: false, error: message });
      return;
    }
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No file uploaded (field "file")' });
      return;
    }
    const data: UploadResult = {
      url: `/uploads/${req.file.filename}`,
      filename: req.file.filename,
      size: req.file.size,
      mimetype: req.file.mimetype,
    };
    const file = req.file;
    const user = (req as AuthedRequest).user!;
    // `?private=1`: a scout voice memo — the uploader's own, kept out of the shared library.
    const isPrivate = req.query.private === '1';
    let release = () => {};
    assertRoom(user, file.size)
      .then((r) => {
        release = r;
        return claim(file.filename, user.id);
      })
      .then(() => (isPrivate ? markPrivate(file.filename) : undefined))
      .then(() => res.status(201).json({ success: true, data }))
      .finally(() => release())
      .catch((e: unknown) => {
        // Over the author's storage cap (or a failed claim): don't keep the file.
        try {
          unlinkSync(join(UPLOAD_DIR, file.filename));
        } catch {
          /* already gone */
        }
        if (e instanceof StorageFullError) res.status(413).json({ success: false, error: e.message });
        else res.status(500).json({ success: false, error: 'Upload failed' });
      });
  });
});

// POI photos (scouting). Separate allowlist/limit from audio; same safe-extension policy.
uploadRouter.post('/image', (req, res) => {
  imageUpload.single('file')(req, res, (err: unknown) => {
    if (err) {
      const message = err instanceof Error ? err.message : 'Upload failed';
      res.status(400).json({ success: false, error: message });
      return;
    }
    if (!req.file) {
      res.status(400).json({ success: false, error: 'No file uploaded (field "file")' });
      return;
    }
    const data: UploadResult = {
      url: `/uploads/${req.file.filename}`,
      filename: req.file.filename,
      size: req.file.size,
      mimetype: req.file.mimetype,
    };
    const file = req.file;
    const user = (req as AuthedRequest).user!;
    let release = () => {};
    assertRoom(user, file.size)
      .then((r) => {
        release = r;
        return claim(file.filename, user.id);
      })
      .then(() => res.status(201).json({ success: true, data }))
      .finally(() => release())
      .catch((e: unknown) => {
        // Over the author's storage cap (or a failed claim): don't keep the file.
        try {
          unlinkSync(join(UPLOAD_DIR, file.filename));
        } catch {
          /* already gone */
        }
        if (e instanceof StorageFullError) res.status(413).json({ success: false, error: e.message });
        else res.status(500).json({ success: false, error: 'Upload failed' });
      });
  });
});
