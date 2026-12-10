import { randomUUID } from 'node:crypto';
import { unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import sharp from 'sharp';
import type { ClipKind, UploadResult } from '@audioworld/shared';
import { UPLOAD_DIR } from '../env';
import { claim, deleteMeta, setMeta } from '../models/upload';
import { ElevenError } from './eleven';
import { assertRoomById } from './storage';

/** Hard cap on a single generated file (defence-in-depth; real mp3s are far smaller). */
const MAX_GENERATED_BYTES = 30 * 1024 * 1024;

/** Widest a saved generated image is kept (covers show at most this wide). */
const MAX_IMAGE_WIDTH = 1600;

/** Store a generated image as an upload, re-encoded as WebP: a cover the start page
 *  loads fast on a phone (a model's PNG is ~2 MB; this is a tenth of that). */
export async function saveImage(bytes: Buffer, ownerId: string): Promise<UploadResult> {
  const webp = await sharp(bytes)
    .resize({ width: MAX_IMAGE_WIDTH, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer();
  const release = await assertRoomById(ownerId, webp.length);
  const filename = `${randomUUID()}.webp`;
  try {
    writeFileSync(join(UPLOAD_DIR, filename), webp);
    await claim(filename, ownerId);
  } catch (e) {
    // Don't leave an ownerless file behind (nobody but an admin could delete it).
    try {
      unlinkSync(join(UPLOAD_DIR, filename));
    } catch {
      /* never written */
    }
    try {
      await deleteMeta(filename);
    } catch {
      /* no row */
    }
    throw e;
  } finally {
    release();
  }
  return { url: `/uploads/${filename}`, filename, size: webp.length, mimetype: 'image/webp' };
}

/** Persist generated mp3 bytes into the sound library, exactly like an upload. */
export async function saveToLibrary(
  bytes: Buffer,
  description: string,
  kind: ClipKind,
  ownerId: string
): Promise<UploadResult> {
  if (bytes.length > MAX_GENERATED_BYTES) {
    throw new ElevenError('Generated audio was unexpectedly large', 502);
  }
  const release = await assertRoomById(ownerId, bytes.length);
  const filename = `${randomUUID()}.mp3`;
  try {
    writeFileSync(join(UPLOAD_DIR, filename), bytes);
    await setMeta(filename, description.slice(0, 200), kind);
    await claim(filename, ownerId);
  } catch (e) {
    // Don't leave an ownerless file behind (nobody but an admin could delete it).
    try {
      unlinkSync(join(UPLOAD_DIR, filename));
    } catch {
      /* never written */
    }
    try {
      await deleteMeta(filename);
    } catch {
      /* no row */
    }
    throw e;
  } finally {
    release();
  }
  return { url: `/uploads/${filename}`, filename, size: bytes.length, mimetype: 'audio/mpeg' };
}
