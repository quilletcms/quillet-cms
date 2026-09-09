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
}
