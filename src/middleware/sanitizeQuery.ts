import { NextFunction, Request, Response } from 'express';
import { ApiError } from '../utils/ApiError';

/**
 * Blocks NoSQL operator injection through the query string. Express's
 * default (qs) parser turns `?status[$ne]=done` into `{ status: { $ne:
 * 'done' } }`, and several controllers copy query values straight into
 * Mongoose filters. Every legitimate query param in this API is a plain
 * string (or a repeated string), so any object value — or any `$`-prefixed
 * key — is rejected with a 400 before a controller ever sees it.
 */
export function sanitizeQuery(req: Request, _res: Response, next: NextFunction): void {
  for (const [key, value] of Object.entries(req.query)) {
    const values = Array.isArray(value) ? value : [value];
    if (key.includes('$') || values.some((v) => typeof v !== 'string')) {
      next(ApiError.badRequest(`Invalid query parameter "${key}"`));
      return;
    }
  }
  next();
}
