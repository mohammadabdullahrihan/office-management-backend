/** @type {import('jest').Config} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testMatch: ['<rootDir>/tests/**/*.test.ts'],
  globalSetup: '<rootDir>/tests/globalSetup.ts',
  globalTeardown: '<rootDir>/tests/globalTeardown.ts',
  setupFiles: ['<rootDir>/tests/setupEnv.ts'],
  setupFilesAfterEnv: ['<rootDir>/tests/setupAfterEnv.ts'],
  // check-in/checkout status assertions depend on getWorkingHours() ->
  // Settings, and the mongodb-memory-server binary can take a few seconds to
  // spin up on a cold cache — give individual tests room before timing out.
  testTimeout: 30000,
  transform: {
    '^.+\\.ts$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.test.json' }],
  },
  collectCoverageFrom: ['src/**/*.ts', '!src/server.ts', '!src/seed.ts', '!src/types/**'],
  coverageDirectory: '<rootDir>/coverage',
  // Serial execution: every test file shares one in-memory mongod (see
  // tests/globalSetup.ts) but each gets its own logical database (see
  // tests/setupEnv.ts), so parallel workers would be safe on data isolation
  // grounds — this is set to 1 purely because mongodb-memory-server's single
  // mongod process becomes the bottleneck either way, and serial output is
  // far easier to read when a test fails.
  maxWorkers: 1,
  // express-rate-limit's MemoryStore keeps a periodic cleanup `setInterval`
  // alive for the process lifetime (by design, for a long-running server —
  // there's no public "shut this down" hook meant for a short-lived test
  // process). Harmless here: each test file's Express app is thrown away
  // when the file finishes, forceExit just skips waiting on that handle.
  forceExit: true,
};
