/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: '.',
  testRegex: 'test/.*\\.(e2e-spec|spec)\\.ts$',
  // One Redis database per worker keeps parallel suites isolated, and Redis
  // ships with 16 (0-15); worker ids are 1-based, so cap workers at 15.
  maxWorkers: 15,
}
