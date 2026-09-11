import { ifNoneMatches } from '../src/common/http/if-none-match'

/**
 * The comparison two surfaces now share.
 *
 * Covered directly rather than only through delivery's 304, because the moment
 * a second caller — the types route — relies on it, "does this header name my
 * entity" stops being one endpoint's detail: a comparison that quietly became
 * strong would leave both of them answering 200 forever, which no test of a
 * happy path ever notices.
 */
describe('a conditional request', () => {
  const ETAG = 'W/"abc123"'

  it('matches the tag it was given, weakness marker or not', () => {
    expect(ifNoneMatches(ETAG, ETAG)).toBe(true)
    expect(ifNoneMatches('"abc123"', ETAG)).toBe(true)
    expect(ifNoneMatches(ETAG, '"abc123"')).toBe(true)
  })

  it('matches any one of the copies a client says it holds', () => {
    expect(ifNoneMatches('W/"old", W/"abc123"', ETAG)).toBe(true)
    expect(ifNoneMatches('W/"old", W/"older"', ETAG)).toBe(false)
  })

  it('treats * as “whatever I have”, and no header as nothing at all', () => {
    expect(ifNoneMatches('*', ETAG)).toBe(true)
    expect(ifNoneMatches(undefined, ETAG)).toBe(false)
    expect(ifNoneMatches('', ETAG)).toBe(false)
  })
})
