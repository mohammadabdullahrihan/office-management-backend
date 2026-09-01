import type { IncomingMessage, ServerResponse } from 'http';
import { createApp } from '../src/app';
import { connectDB } from '../src/config/db';
import { startReminderScheduler } from '../src/services/reminders';

/**
 * Vercel serverless entry point. Everything else in this codebase (app.ts,
 * server.ts, routes/controllers/...) is unchanged and still works for local
 * dev (`npm run dev`) / a traditional Node host (`npm run build && npm
 * start`) exactly as before — this file is the ONLY thing Vercel-specific.
 *
 * `vercel.json` rewrites every request to this one function, so the Express
 * app inside handles routing exactly as it does locally (`/api/health`,
 * `/api/auth/login`, etc. all still work — nothing about the route
 * definitions changes for serverless).
 *
 * `app` and the DB connection are memoized at module scope: a "warm"
 * container reuses both across invocations (this module is only
 * re-evaluated on a cold start), so this only pays the connect cost once
 * per container rather than once per request. `connectDB()` itself is also
 * idempotent (see config/db.ts's readyState guard) as a second line of
 * defense.
 */
let appPromise: ReturnType<typeof buildApp> | null = null;

async function buildApp() {
  await connectDB();
  // Cron jobs still get registered here, but startReminderScheduler() itself
  // no-ops on Vercel (process.env.VERCEL is set) — see its doc comment.
  // Left in place rather than removed so this file behaves identically to
  // server.ts's bootstrap() and nothing silently diverges between the two
  // entry points.
  startReminderScheduler();
  return createApp();
}

function getApp() {
  if (!appPromise) appPromise = buildApp();
  return appPromise;
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getApp();
  app(req, res);
}
