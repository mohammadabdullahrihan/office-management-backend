import { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import mongoose from 'mongoose';
import { MulterError } from 'multer';
import { ApiError } from '../utils/ApiError';

/** 404 fallback for unmatched routes. */
export function notFoundHandler(req: Request, res: Response): void {
  res.status(404).json({
    success: false,
    message: `Route not found: ${req.method} ${req.originalUrl}`,
    errors: [],
  });
}

/**
 * Central error formatter. Normalizes ApiError, Zod validation errors,
 * Mongoose errors and unexpected errors into the standard
 * { success: false, message, errors } shape.
 */
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof ApiError) {
    res.status(err.statusCode).json({
      success: false,
      message: err.message,
      errors: err.errors,
    });
    return;
  }

  if (err instanceof MulterError) {
    res.status(400).json({
      success: false,
      message: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 10MB size limit' : err.message,
      errors: [],
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  if (err instanceof mongoose.Error.ValidationError) {
    res.status(400).json({
      success: false,
      message: 'Validation failed',
      errors: Object.values(err.errors).map((e) => ({ path: e.path, message: e.message })),
    });
    return;
  }

  if (err instanceof mongoose.Error.CastError) {
    res.status(400).json({
      success: false,
      message: `Invalid value for field "${err.path}"`,
      errors: [],
    });
    return;
  }

  if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000) {
    const keyValue = (err as { keyValue?: Record<string, unknown> }).keyValue || {};
    res.status(409).json({
      success: false,
      message: `Duplicate value for: ${Object.keys(keyValue).join(', ')}`,
      errors: [],
    });
    return;
  }

  // eslint-disable-next-line no-console
  console.error('[error]', err);
  // Internal error text (driver messages etc.) stays in the server log;
  // production clients only ever see a generic message.
  const exposeMessage = process.env.NODE_ENV !== 'production' && err instanceof Error;
  res.status(500).json({
    success: false,
    message: exposeMessage ? (err as Error).message : 'Internal server error',
    errors: [],
  });
}
