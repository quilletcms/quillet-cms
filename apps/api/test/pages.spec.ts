import { isPageSchema } from '../src/schemas/pages'

describe('isPageSchema', () => {
  it('is true only for a root that says page: true', () => {
    expect(isPageSchema({ type: 'object', 'x-quillet': { page: true } })).toBe(true)
  })

  it('is false for a component that says nothing', () => {
    expect(isPageSchema({ type: 'object', properties: {} })).toBe(false)
    expect(isPageSchema({ type: 'object', 'x-quillet': { singleton: true } })).toBe(false)
  })

  /**
   * The body may be a schema straight off a request, so every shape a caller
   * could be holding has to answer rather than throw.
   */
  it('is false for anything that is not an object with an object keyword', () => {
    for (const body of [
      null,
      undefined,
      'page',
      42,
      [],
      { 'x-quillet': null },
      { 'x-quillet': [] },
    ]) {
      expect(isPageSchema(body)).toBe(false)
    }
  })

  it('is false for a page that is not literally true', () => {
    for (const page of ['true', 1, {}]) {
      expect(isPageSchema({ 'x-quillet': { page } })).toBe(false)
    }
  })
})
