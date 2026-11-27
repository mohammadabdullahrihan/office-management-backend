import { createApp } from './app';
import { connectDB } from './config/db';
import { env } from './config/env';
import { startReminderScheduler } from './services/reminders';
import { startDigestScheduler } from './services/digest';

async function bootstrap(): Promise<void> {
  await connectDB();

  // Background cron jobs (deadline / late check-in / missed check-in
  // reminders — see src/services/reminders.ts). Each job internally no-ops
  // when the DB isn't connected, so it's always safe to register here
  // regardless of connectDB()'s outcome.
  startReminderScheduler();
  startDigestScheduler();

  const app = createApp();

  const server = app.listen(env.port, () => {
    // eslint-disable-next-line no-console
    console.log(`[server] Fieldwise API listening on http://localhost:${env.port}`);
    // eslint-disable-next-line no-console
    console.log(`[server] CORS origin: ${env.corsOrigin}`);
  });

  const shutdown = (signal: string) => {
    // eslint-disable-next-line no-console
    console.log(`[server] Received ${signal}, shutting down gracefully...`);
    server.close(() => {
      // eslint-disable-next-line no-console
      console.log('[server] Closed all connections');
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

bootstrap().catch((error) => {
  // eslint-disable-next-line no-console
  console.error('[server] Fatal error during bootstrap:', error);
  process.exit(1);
});
