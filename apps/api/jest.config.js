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
  // One Redis database per worker keeps parallel suites isolated, and Redis
  // ships with 16 (0-15); worker ids are 1-based, so 15 is the hard ceiling.
  // Four is a laptop's worth of parallel mongo clients and jest processes; CI,
  // with more cores to spend, can raise it up to the cap with `--maxWorkers`.
  maxWorkers: 4,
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
