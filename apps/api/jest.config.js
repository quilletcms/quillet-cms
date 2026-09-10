/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testRegex: 'test/.*\\.(e2e-spec|spec)\\.ts$',
  // One Redis database per worker keeps parallel suites isolated, and Redis
  // ships with 16 (0-15); worker ids are 1-based, so 15 is the hard ceiling.
  // The default is well below it because every worker boots an in-memory Mongo
  // replica set of its own, and fifteen of those starting at once time out on a
  // laptop long before Redis is the constraint. CI, with more cores to spend,
  // can raise it up to the cap with `--maxWorkers`.
  maxWorkers: 4,
  // Six times jest's default. Almost every suite boots an in-memory Mongo
  // replica set in a `beforeAll`, and starting a mongod takes a large and
  // machine-dependent fraction of five seconds — so under any real parallel
  // load the *setup* was what timed out, and the failure surfaced as a run of
  // unrelated assertions failing in whichever suite lost the race. Worse, a
  // timed-out `beforeAll` leaves jest running the tests against an application
  // whose routes are not registered yet, which answers a perfectly good request
  // with Express's own 404. None of that is a deadline anyone chose: no test
  // here asserts on how long anything takes.
  testTimeout: 30_000,
}
