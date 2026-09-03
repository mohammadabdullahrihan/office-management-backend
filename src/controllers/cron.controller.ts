import { Request, Response } from 'express';
import { asyncHandler } from '../utils/asyncHandler';
import { sendSuccess } from '../utils/ApiResponse';
import { ApiError } from '../utils/ApiError';
import { env } from '../config/env';
import { runAllReminderChecks } from '../services/reminders';
import { runWeeklyDigest } from '../services/digest';

/** Shared check both cron endpoints below use — see runReminders' own doc comment for the full rationale. */
function assertValidCronSecret(req: Request): void {
  if (!env.cronSecret) {
    throw ApiError.internal('CRON_SECRET is not configured on the server — set it before scheduling this endpoint.');
  }
  const header = req.headers.authorization;
  const bearer = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : undefined;
  const provided = bearer || (req.query.secret as string | undefined);
  if (provided !== env.cronSecret) {
    throw ApiError.unauthorized('Invalid or missing cron secret');
  }
}

/**
 * POST /api/cron/reminders — the serverless stand-in for
 * `startReminderScheduler()`'s in-process node-cron jobs (see
 * services/reminders.ts's doc comment for why node-cron can't run on
 * Vercel). Meant to be hit on a schedule by Vercel Cron (see vercel.json)
 * or any external cron service — not by a logged-in user, hence no
 * `authenticate` middleware; instead it's gated on a shared secret so
 * nobody else can trigger it (or spam Notification rows) by guessing the URL.
 */
export const runReminders = asyncHandler(async (req: Request, res: Response) => {
  assertValidCronSecret(req);

  await runAllReminderChecks();

  sendSuccess(res, {}, 'Reminder checks completed');
});

/**
 * GET /api/cron/digest — the serverless stand-in for
 * `startDigestScheduler()`'s in-process node-cron job (see
 * services/digest.ts), same CRON_SECRET-gated shape as runReminders above.
 */
export const runDigest = asyncHandler(async (req: Request, res: Response) => {
  assertValidCronSecret(req);

  await runWeeklyDigest();

  sendSuccess(res, {}, 'Weekly digest completed');
});
