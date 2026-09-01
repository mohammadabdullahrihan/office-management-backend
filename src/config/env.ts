import dotenv from 'dotenv';

dotenv.config();

const corsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173';

/** Relying Party ID for WebAuthn = the frontend's hostname, no protocol/port
 * (per the WebAuthn spec). Defaults from CORS_ORIGIN so a single env var
 * change (CORS_ORIGIN) keeps both CORS and biometric login pointed at the
 * right domain in production — override with RP_ID only if they ever diverge. */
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
  publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:5000',
  vapidPublicKey: process.env.VAPID_PUBLIC_KEY || '',
  vapidPrivateKey: process.env.VAPID_PRIVATE_KEY || '',
  vapidSubject: process.env.VAPID_SUBJECT || 'mailto:admin@fieldwise.app',
  webauthnRpName: process.env.RP_NAME || 'Fieldwise',
  webauthnRpId: process.env.RP_ID || deriveRpId(corsOrigin),
  webauthnOrigin: process.env.WEBAUTHN_ORIGIN || corsOrigin,
};

export const isDbConfigured = (): boolean => Boolean(env.mongodbUri);

export const isPushConfigured = (): boolean =>
  Boolean(env.vapidPublicKey && env.vapidPrivateKey);

export const isCloudinaryConfigured = (): boolean => Boolean(env.cloudinaryUrl);
