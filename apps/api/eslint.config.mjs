import config from '@quillet/eslint-config'

export default [
  ...config,
  // Generated: the exact bytes `GET …/types` answers with, compared byte for
  // byte by the type generator's own test (and ignored by Prettier for the same
  // reason). An environment with no data lakes gets `export interface Lakes {}`,
  // which is the right answer and an empty interface all the same.
  { ignores: ['test/fixtures/component-types.d.ts'] },
]
