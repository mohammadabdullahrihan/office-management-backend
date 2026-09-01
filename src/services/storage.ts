import { promises as fs } from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { env, isCloudinaryConfigured } from '../config/env';

/**
 * Storage abstraction for uploaded files.
 *
 * Every caller in the app (currently just `uploads.controller.ts`) goes
 * through `saveUpload` — this is the ONLY module that touches the
 * filesystem or a remote storage provider.
 *
 * Two backends, chosen automatically (graceful degrade, same pattern as
 * MONGODB_URI/VAPID keys elsewhere in this codebase):
 *  - `CLOUDINARY_URL` set → uploads go to Cloudinary, `saveUpload` returns
 *    Cloudinary's CDN URL. This is what production should use — local disk
 *    doesn't survive a redeploy on most hosts.
 *  - `CLOUDINARY_URL` unset → local disk under `<project-root>/uploads`,
 *    served statically by Express at `/uploads/*` (see `app.ts`). Fine for
 *    local development without a Cloudinary account.
 */

if (isCloudinaryConfigured()) {
  // cloudinary.config() with no args reads CLOUDINARY_URL from process.env
  // itself; `secure: true` just forces https URLs in the response.
  cloudinary.config({ secure: true });
}

// `src/services/storage.ts` -> project root is two levels up.
// `dist/services/storage.js` (compiled) -> also two levels up.
// Both resolve to `<project-root>/uploads`.
const UPLOAD_DIR = path.join(__dirname, '../../uploads');

export interface SavedUpload {
  url: string;
  filename: string;
  mimeType: string;
  size: number;
}

/** Strips directory components and replaces unsafe characters. */
function sanitizeFilename(originalName: string): string {
  const base = path.basename(originalName).trim();
  const safe = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  return safe || 'file';
}

function uploadBufferToCloudinary(buffer: Buffer): Promise<UploadApiResponse> {
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        folder: 'fieldwise-uploads',
        resource_type: 'auto', // images and PDFs both land correctly under 'auto'
      },
      (error, result) => {
        if (error || !result) {
          reject(error instanceof Error ? error : new Error(error?.message || 'Cloudinary upload failed'));
          return;
        }
        resolve(result);
      }
    );
    stream.end(buffer);
  });
}

async function saveToCloudinary(file: Express.Multer.File): Promise<SavedUpload> {
  const result = await uploadBufferToCloudinary(file.buffer);
  return {
    url: result.secure_url,
    filename: result.public_id,
    mimeType: file.mimetype,
    size: file.size,
  };
}

async function saveToLocalDisk(file: Express.Multer.File): Promise<SavedUpload> {
  // Vercel (and most serverless hosts) ship a read-only deployment bundle —
  // `UPLOAD_DIR` lives inside it, so this write would fail with a cryptic
  // EROFS/ENOENT deep in fs internals. Fail loudly and actionably instead:
  // the fix is always "set CLOUDINARY_URL", never a code change here.
  if (process.env.VERCEL) {
    throw new Error(
      'Local disk uploads are not supported on Vercel (read-only filesystem). Set the CLOUDINARY_URL environment variable — see .env.example.'
    );
  }

  await fs.mkdir(UPLOAD_DIR, { recursive: true });

  const filename = `${randomUUID()}-${sanitizeFilename(file.originalname)}`;
  const destination = path.join(UPLOAD_DIR, filename);

  await fs.writeFile(destination, file.buffer);

  return {
    url: `${env.publicBaseUrl}/uploads/${filename}`,
    filename,
    mimeType: file.mimetype,
    size: file.size,
  };
}

/**
 * Persists an uploaded file (in-memory buffer from multer) and returns
 * metadata including an absolute, ready-to-use URL.
 */
export async function saveUpload(file: Express.Multer.File): Promise<SavedUpload> {
  return isCloudinaryConfigured() ? saveToCloudinary(file) : saveToLocalDisk(file);
}
