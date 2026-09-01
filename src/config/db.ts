import mongoose from 'mongoose';
import { env, isDbConfigured } from './env';

let hasConnected = false;
let hasWarned = false;

/**
 * Connect to MongoDB Atlas using MONGODB_URI.
 * Never throws / never blocks server boot: if MONGODB_URI is missing or the
 * connection fails, we log a clear warning and let the rest of the app start
 * so frontend development is not blocked. DB-touching routes should check
 * `isDbConnected()` and return a 503 instead of crashing.
 */
export async function connectDB(): Promise<void> {
  // Serverless (Vercel) warm-start guard: `api/index.ts` already memoizes
  // the app/connect promise at module scope for a warm container, but this
  // is a second, cheaper line of defense in case connectDB() is ever called
  // again on an already-connected mongoose instance (readyState 1 = connected,
  // 2 = connecting) — calling mongoose.connect() again in that state is
  // wasted work at best and a redundant-connection warning at worst.
  if (mongoose.connection.readyState === 1 || mongoose.connection.readyState === 2) {
    hasConnected = mongoose.connection.readyState === 1;
    return;
  }

  if (!isDbConfigured()) {
    if (!hasWarned) {
      // eslint-disable-next-line no-console
      console.warn(
        '[db] WARNING: MONGODB_URI is not set. Server will boot without a database connection. ' +
          'Any database-backed route will respond with 503 until MONGODB_URI is configured.'
      );
      hasWarned = true;
    }
    return;
  }

  try {
    mongoose.set('strictQuery', true);
    await mongoose.connect(env.mongodbUri);
    hasConnected = true;
    // eslint-disable-next-line no-console
    console.log('[db] Connected to MongoDB');
  } catch (error) {
    hasConnected = false;
    // eslint-disable-next-line no-console
    console.error('[db] Failed to connect to MongoDB:', (error as Error).message);
    // eslint-disable-next-line no-console
    console.warn('[db] Server will continue running without a database connection.');
  }

  mongoose.connection.on('disconnected', () => {
    hasConnected = false;
    // eslint-disable-next-line no-console
    console.warn('[db] MongoDB disconnected');
  });

  mongoose.connection.on('reconnected', () => {
    hasConnected = true;
    // eslint-disable-next-line no-console
    console.log('[db] MongoDB reconnected');
  });
}

/** Whether an active MongoDB connection is currently established. */
export function isDbConnected(): boolean {
  return hasConnected && mongoose.connection.readyState === 1;
}
