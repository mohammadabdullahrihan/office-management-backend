import fs from 'fs';
import os from 'os';
import path from 'path';
import { MongoMemoryServer } from 'mongodb-memory-server';

const URI_FILE = path.join(__dirname, '.mongo-uri');
// A working mongod 5.0.19 binary is already cached here from prior local
// work (confirmed runnable — the package's own default cache dir under
// node_modules/.cache only has an *incompatible* 8.x build, see the
// `binary.version` comment below). Pointing at it directly skips a
// multi-minute re-download of the same binary.
const EXISTING_BINARY_CACHE = path.join(os.homedir(), '.cache', 'mongodb-binaries');

/**
 * Runs once before any test file, in the same Node process as the Jest CLI
 * (not a worker) — so `globalThis` set here IS visible in globalTeardown.ts,
 * but NOT in the test files themselves (those run in separate worker
 * processes). The in-memory mongod's URI is handed to test-file workers the
 * standard way for that split: write it to a temp file here, then
 * tests/setupEnv.ts (a Jest `setupFiles` entry, which runs inside each
 * worker *before* that worker requires the test file's own imports) reads
 * it back and sets process.env.MONGODB_URI before src/config/env.ts ever
 * evaluates that env var.
 */
export default async function globalSetup(): Promise<void> {
  const mongod = await MongoMemoryServer.create({
    instance: { dbName: 'fieldwise_test' },
    // Pinned: the package's default (9.x) mongod build links against a
    // libc++ newer than what ships on this box (dyld: "Symbol not found:
    // __ZTVNSt3__13pmr25monotonic_buffer_resourceE", i.e. std::pmr, in
    // /usr/lib/libc++.1.dylib — the binary needs a macOS/Xcode SDK newer
    // than what's installed here). 5.0.19 is confirmed working locally.
    binary: { version: '5.0.19', downloadDir: EXISTING_BINARY_CACHE },
  });
  (globalThis as unknown as { __MONGOD__?: MongoMemoryServer }).__MONGOD__ = mongod;
  fs.writeFileSync(URI_FILE, mongod.getUri(), 'utf-8');
}
