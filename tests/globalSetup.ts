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

// mongod 5.0.19 has no published binary for Debian 12+ (mongodb-memory-server
// throws KnownVersionIncompatibilityError before even trying to download —
// see MongoBinaryDownloadUrl's own Debian version table, which only maps
// 5.0.x as far back as Debian 10/11). That pin was chosen for a macOS box
// (see the version comment below); on Linux we instead let the package pick
// its own default-compatible build, cached separately so switching platforms
// never fights over one cache dir with mismatched binaries in it.
const isLinux = os.platform() === 'linux';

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
    binary: isLinux
      ? // No version pin here: let mongodb-memory-server resolve whatever
        // build its own compatibility table says this distro can run,
        // downloaded once and cached under its normal default location.
        undefined
      : // Pinned: the package's default (9.x) mongod build links against a
        // libc++ newer than what ships on this (macOS) box (dyld: "Symbol
        // not found: __ZTVNSt3__13pmr25monotonic_buffer_resourceE", i.e.
        // std::pmr, in /usr/lib/libc++.1.dylib — the binary needs a
        // macOS/Xcode SDK newer than what's installed here). 5.0.19 is
        // confirmed working locally.
        { version: '5.0.19', downloadDir: EXISTING_BINARY_CACHE },
  });
  (globalThis as unknown as { __MONGOD__?: MongoMemoryServer }).__MONGOD__ = mongod;
  fs.writeFileSync(URI_FILE, mongod.getUri(), 'utf-8');
}
