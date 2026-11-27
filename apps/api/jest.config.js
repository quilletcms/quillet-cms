/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testRegex: 'test/.*\\.(e2e-spec|spec)\\.ts$',
  // One mongod for the whole run, started before the workers exist and shared
  // by every suite through `TEST_MONGO_URI`. Suites stay isolated by taking a
  // database of their own on it — see `test/setup.ts`.
  globalSetup: '<rootDir>/test/global-setup.ts',
  globalTeardown: '<rootDir>/test/global-teardown.ts',
  // Runs in every worker before any test does. It disables HTTP keep-alive,
  // which is not a preference: see the file for the failure it removes.
  setupFiles: ['<rootDir>/test/http-agent.ts'],
  // Four is a laptop's worth of parallel mongo clients and jest processes; CI,
  // with more cores to spend, can raise it with `--maxWorkers`. There is no
  // ceiling any more: workers used to take a Redis *database* each, which
  // capped them at the 16 Redis ships with, and now take a key namespace each
  // — see `testKeyPrefix` in `test/setup.ts`.
  maxWorkers: 4,
  // A worker keeps about 50 MB of every e2e file it has run — each one loads
  // the whole app into a module registry of its own, and something holds the
  // old registries — so its heap grows by the file count, not by any one
  // file. Measured at `--maxWorkers=2` with 132 suites: one worker reached
  // 2146 MB after its 67th file. Node sizes its default old space from the
  // machine's memory, and on CI's two-core runner that is about 2 GB, which
  // is where a worker died. A worker past 1 GB after a file is replaced before
  // its next, so none starts a file above about 1.1 GB, which leaves the
  // other half of a 2 GB heap for what one file allocates on its own (the
  // largest, seeding a thousand documents, adds well under 200 MB). Jest
  // reads `heapUsed` without collecting first, so it may recycle a little
  // early; a respawn costs a second or two, a few times a run.
  workerIdleMemoryLimit: '1GB',
  // Twice jest's default, and no more. Booting a mongod used to happen inside
  // each suite's `beforeAll`, which put seconds of process startup under this
  // deadline; with that moved to `globalSetup` a `withTestApp` is a Nest boot,
  // an index build and a `listen`. Measured under a full four-worker run, that
  // is 1.5s for the first one in a worker and 370-490ms after — so ten seconds
  // is about six times the slowest hook there is. That is headroom for a loaded
  // CI box without hiding a regression: if this number ever needs raising
  // again, something has got slower and that is the thing to look at. The one
  // genuinely long test asks for a timeout of its own.
  testTimeout: 10_000,
}
