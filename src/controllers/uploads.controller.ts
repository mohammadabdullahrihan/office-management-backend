import { Request, Response } from 'express';
import multer, { FileFilterCallback } from 'multer';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { saveUpload } from '../services/storage';

const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'application/pdf',
]);

const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB

function fileFilter(_req: Request, file: Express.Multer.File, callback: FileFilterCallback): void {
  if (!ALLOWED_MIME_TYPES.has(file.mimetype)) {
    callback(new ApiError(415, `Unsupported file type: ${file.mimetype}`));
    return;
  }
  callback(null, true);
}

/**
 * Multer middleware — buffers the file in memory (never touches disk
 * itself) so that `storage.ts` remains the single place that persists
 * uploads. Field name must be `file`.
 */
export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_FILE_SIZE_BYTES },
  fileFilter,
}).single('file');

/** POST /api/uploads — any authenticated user. */
export const uploadFile = asyncHandler(async (req: Request, res: Response) => {
  if (!req.file) {
    throw ApiError.badRequest('No file provided. Attach a file under the "file" field.');
  }

  const result = await saveUpload(req.file);

  sendSuccess(res, result, 'File uploaded successfully', 201);
});
