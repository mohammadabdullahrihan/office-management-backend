import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { env } from '../config/env';
import { ApiError } from '../utils/ApiError';

/** Constant-time comparison (timingSafeEqual needs equal-length buffers). */
function keysMatch(provided: string, expected: string): boolean {
  const a = crypto.createHash('sha256').update(provided).digest();
  const b = crypto.createHash('sha256').update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

/**
 * Guards /api/integrations/*: the caller is another backend (the Princeton CRM), not a
 * logged-in user, so there is no `authenticate`/RBAC here. The shared secret must arrive
 * as `Authorization: Bearer <key>` (never in the query string, it would end up in logs).
 * Same shape as the CRON_SECRET check in controllers/cron.controller.ts.
 */
export function requireIntegrationKey(req: Request, _res: Response, next: NextFunction): void {
  if (!env.crmIntegrationKey) {
    next(ApiError.serviceUnavailable('CRM integration is not configured on this server.'));
    return;
  }
  const header = req.headers.authorization;
  const provided = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : '';
  if (!provided || !keysMatch(provided, env.crmIntegrationKey)) {
    next(ApiError.unauthorized('Invalid or missing integration key'));
    return;
  }
  next();
}
