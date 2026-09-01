import fs from 'fs';
import path from 'path';
import { MongoMemoryServer } from 'mongodb-memory-server';

const URI_FILE = path.join(__dirname, '.mongo-uri');

/** Stops the in-memory mongod started in globalSetup.ts and removes the handoff file. */
export default async function globalTeardown(): Promise<void> {
  const mongod = (globalThis as unknown as { __MONGOD__?: MongoMemoryServer }).__MONGOD__;
  if (mongod) await mongod.stop();
  if (fs.existsSync(URI_FILE)) fs.unlinkSync(URI_FILE);
}
