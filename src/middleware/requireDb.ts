import { NextFunction, Request, Response } from 'express';
import { isDbConnected } from '../config/db';
import { ApiError } from '../utils/ApiError';

/**
 * Guards any route that touches MongoDB. Returns a clean 503 instead of
 * letting the request crash when MONGODB_URI is unset or unreachable.
 */
export function requireDb(_req: Request, _res: Response, next: NextFunction): void {
  if (!isDbConnected()) {
    next(ApiError.serviceUnavailable('Database not configured. Set MONGODB_URI to enable this feature.'));
    return;
  }
  next();
}
