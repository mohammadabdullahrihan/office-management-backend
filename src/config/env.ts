import dotenv from 'dotenv';

dotenv.config();

// CORS_ORIGIN may be a single origin or a comma-separated list — the latter
// matters once there's more than one legitimate frontend origin in
// production (e.g. a Netlify custom domain *and* its netlify.app subdomain,
// or deploy-preview URLs). `corsOrigin` (singular) stays the first entry,
// used wherever exactly one origin is needed (WebAuthn RP derivation below);
// `corsOrigins` (plural, in `env` below) is the full allowlist app.ts checks against.
const corsOriginRaw = process.env.CORS_ORIGIN || 'http://localhost:5173';
const corsOrigins = corsOriginRaw.split(',').map((o) => o.trim()).filter(Boolean);
const corsOrigin = corsOrigins[0] || 'http://localhost:5173';

/** Relying Party ID for WebAuthn = the frontend's hostname, no protocol/port
 * (per the WebAuthn spec). Defaults from CORS_ORIGIN's first origin so a
 * single env var change (CORS_ORIGIN) keeps both CORS and biometric login
 * pointed at the right domain in production — override with RP_ID only if
 * they ever diverge. */
function deriveRpId(origin: string): string {
  try {
    return new URL(origin).hostname;
  } catch {
    return 'localhost';
  }
}

/**
 * Centralized, typed access to environment variables.
 * Only MONGODB_URI is allowed to be missing at boot time (graceful degrade).
 */
export const env = {
  port: parseInt(process.env.PORT || '5000', 10),
  nodeEnv: process.env.NODE_ENV || 'development',
  mongodbUri: process.env.MONGODB_URI || '',
  jwtAccessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret-change-me',
  jwtRefreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret-change-me',
  jwtAccessExpires: process.env.JWT_ACCESS_EXPIRES || '15m',
  jwtRefreshExpires: process.env.JWT_REFRESH_EXPIRES || '7d',
  cloudinaryUrl: process.env.CLOUDINARY_URL || '',
  corsOrigin,
  corsOrigins,
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:5000',
  // Shared secret an external scheduler (Vercel Cron or any other cron
  // service) must present to POST /api/cron/reminders — see
  // controllers/cron.controller.ts. Only relevant on serverless deploys
  // where the in-process node-cron scheduler (services/reminders.ts) can't
  // run; unset means that endpoint always rejects, and local dev is
  // unaffected since server.ts still runs the in-process scheduler directly.
  cronSecret: process.env.CRON_SECRET || '',
  // Shared secret the Princeton CRM backend presents (Authorization: Bearer ...) when it
  // pushes data into this app — see routes/integrations.routes.ts. Unset means every
  // /api/integrations/* call is rejected with 503, so the integration is off by default.
  crmIntegrationKey: process.env.CRM_INTEGRATION_KEY || '',
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@fieldwise.app',
  webauthnRpName: process.env.RP_NAME || 'Fieldwise',
  webauthnRpId: process.env.RP_ID || deriveRpId(corsOrigin),
  webauthnOrigin: process.env.WEBAUTHN_ORIGIN || corsOrigin,
  // Weekly digest email (services/digest.ts) — same graceful-degrade
  // convention as Cloudinary/VAPID/Mongo above: unset means the feature
  // silently no-ops (services/email.ts) rather than crashing anything.
  smtpHost: process.env.SMTP_HOST || '',
  smtpPort: parseInt(process.env.SMTP_PORT || '587', 10),
  smtpUser: process.env.SMTP_USER || '',
  smtpPass: process.env.SMTP_PASS || '',
  smtpFrom: process.env.SMTP_FROM || 'Fieldwise <no-reply@fieldwise.app>',
};

export const isDbConfigured = (): boolean => Boolean(env.mongodbUri);

export const isPushConfigured = (): boolean =>
  Boolean(env.vapidPublicKey && env.vapidPrivateKey);

export const isCloudinaryConfigured = (): boolean => Boolean(env.cloudinaryUrl);

export const isEmailConfigured = (): boolean =>
  Boolean(env.smtpHost && env.smtpUser && env.smtpPass);
