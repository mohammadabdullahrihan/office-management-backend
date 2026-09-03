import { Router } from 'express';
import { runReminders, runDigest } from '../controllers/cron.controller';

const router = Router();

// No `authenticate`/`requireDb` here on purpose — the caller is a scheduler
// (Vercel Cron / an external cron service), not a logged-in user, and
// `runReminders` already no-ops safely when the DB isn't connected (each
// check in services/reminders.ts is gated by `runGuarded`). Protected
// instead by the CRON_SECRET check inside the controller.
//
// GET, not POST: Vercel Cron always issues a GET request to the configured
// path (see vercel.json's `crons` entry) — and when CRON_SECRET is set as a
// Vercel env var, Vercel automatically attaches it as `Authorization: Bearer
// <CRON_SECRET>` on that request, which is exactly what the controller
// checks for. Also reachable by any other external cron service the same
// way (or with `?secret=` for ones that can't set headers).
router.get('/reminders', runReminders);
router.get('/digest', runDigest);

export default router;
