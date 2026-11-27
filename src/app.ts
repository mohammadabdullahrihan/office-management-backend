import path from 'path';
import express, { Application, Request, Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import { env } from './config/env';
import { connectDB, isDbConnected } from './config/db';
import apiRoutes from './routes';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { apiLimiter } from './middleware/rateLimit';
import { sanitizeQuery } from './middleware/sanitizeQuery';
import { renderStatusPage } from './views/statusPage';

export function createApp(): Application {
  const app = express();

  app.use(helmet());
  app.use(
    cors({
      // CORS_ORIGIN can list more than one allowed origin (comma-separated —
      // see config/env.ts) — e.g. a Netlify custom domain plus its
      // *.netlify.app subdomain. `origin` undefined means no Origin header
      // at all (curl, server-to-server, same-origin requests), which is
      // always allowed; anything present must match the allowlist exactly.
      origin(origin, callback) {
        if (!origin || env.corsOrigins.includes(origin)) {
          callback(null, true);
          return;
        }
        callback(new Error(`CORS: origin not allowed: ${origin}`));
      },
      credentials: true,
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(morgan(env.nodeEnv === 'production' ? 'combined' : 'dev'));

  // Serve locally-stored uploads. `src/app.ts` and the compiled `dist/app.js`
  // are both exactly one directory below the project root, so `../uploads`
  // resolves correctly in both `npm run dev` (tsx) and `npm run build && npm start`.
  //
  // helmet()'s default Cross-Origin-Resource-Policy is `same-origin`, which
  // blocks the frontend (a different origin, e.g. localhost:5173) from
  // loading these as <img src> — the browser throws
  // ERR_BLOCKED_BY_RESPONSE.NotSameOrigin even though the request itself
  // succeeds. Relax it to `cross-origin` for this one static route only
  // (uploaded files are meant to be publicly loadable); every other route
  // keeps helmet's stricter default.
  app.use(
    '/uploads',
    (_req, res, next) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      next();
    },
    express.static(path.join(__dirname, '../uploads'))
  );

  // Human-facing status page at the API root — otherwise visiting the
  // backend's own URL (checking a fresh deploy, sanity-checking the domain)
  // just hits notFoundHandler's bare 404. Purely cosmetic: it reads its data
  // from /api/health below, it isn't a route anything else depends on.
  app.get('/', (_req: Request, res: Response) => {
    res.status(200).type('html').send(renderStatusPage());
  });

  // Health check — always available, reports DB connectivity without requiring it.
  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({
      success: true,
      message: 'Fieldwise API is running',
      data: {
        status: 'ok',
        dbConnected: isDbConnected(),
        env: env.nodeEnv,
        uptimeSeconds: process.uptime(),
        timestamp: new Date().toISOString(),
      },
    });
  });

  app.use('/api', sanitizeQuery, apiLimiter, apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

// ---------------------------------------------------------------------------
// Defensive fallback — NOT the intended Vercel entry point (that's
// api/index.ts; see vercel.json's explicit `functions` scope, which is what
// should keep this file from ever being deployed as its own function). This
// exists only so that if a Vercel project setting somehow still invokes this
// file directly, it fails safely (serves the app) instead of crashing with
// "Invalid export found... default export must be a function or server" —
// which is exactly the error a *named*-only export (createApp above)
// produces in that scenario. Every normal consumer (server.ts, api/index.ts)
// imports `{ createApp }` by name and never touches this.
// ---------------------------------------------------------------------------
let fallbackAppPromise: Promise<Application> | null = null;

async function getFallbackApp(): Promise<Application> {
  if (!fallbackAppPromise) {
    fallbackAppPromise = connectDB().then(() => createApp());
  }
  return fallbackAppPromise;
}

export default async function vercelFallbackHandler(req: Request, res: Response): Promise<void> {
  const app = await getFallbackApp();
  app(req, res);
}
