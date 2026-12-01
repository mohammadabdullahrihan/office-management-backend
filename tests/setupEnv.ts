import fs from 'fs';
import path from 'path';

// A Jest `setupFiles` entry — runs once per test file, inside that file's
// own worker process, and (crucially) *before* the test file's own imports
// are required. src/config/env.ts reads process.env.MONGODB_URI (and the
// JWT secrets) into a `const` object the very first time it's imported, so
// these must land in process.env here, not in a beforeAll — by the time any
// `beforeAll` runs, env.ts has already been evaluated with whatever was in
// process.env at import time.
const uri = fs.readFileSync(path.join(__dirname, '.mongo-uri'), 'utf-8').trim();

process.env.MONGODB_URI = uri;
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-access-secret';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret';
process.env.JWT_ACCESS_EXPIRES = '15m';
process.env.JWT_REFRESH_EXPIRES = '7d';
process.env.CORS_ORIGIN = 'http://localhost:5173';
// Forced empty, not just "left unset" — dotenv.config() only skips a var
// that's *already present* in process.env, and the real backend/.env this
// repo runs against has real CLOUDINARY_URL/VAPID_* values for local dev.
// Without this, tests/uploads.test.ts would upload real files to that
// Cloudinary account and tests/push.test.ts would see push as "enabled".
// storage.ts/push.ts's isConfigured() guards both treat '' as falsy, so this
// deterministically exercises their documented graceful-degrade path.
process.env.CLOUDINARY_URL = '';
process.env.VAPID_PUBLIC_KEY = '';
process.env.VAPID_PRIVATE_KEY = '';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';
process.env.CRM_INTEGRATION_KEY = 'test-crm-integration-key';
