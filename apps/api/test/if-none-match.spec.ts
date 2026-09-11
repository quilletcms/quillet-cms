import { ifMatchHash } from '../src/common/http/if-match'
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

/**
 * The other half of a conditional request: the one validator a save was made
 * conditional on.
 *
 * Covered directly because everything downstream of it is a refusal — a header
 * that stopped parsing would answer 422 on every save that sent one, and a
 * parser that grew lax would let a validator from somewhere else through as if
 * it named the head.
 */
describe('ifMatchHash', () => {
  it('reads the hash out of the weak and the strong form', () => {
    const hash = 'a'.repeat(64)
    expect(ifMatchHash(`W/"${hash}"`)).toBe(hash)
    expect(ifMatchHash(`"${hash}"`)).toBe(hash)
    expect(ifMatchHash(`  W/"${hash}"  `)).toBe(hash)
  })

  it('answers null for anything this API did not issue', () => {
    for (const header of [
      undefined,
      '',
      '*',
      'not-an-etag',
      `W/"${'A'.repeat(64)}"`,
      'W/"abc"',
      `"${'a'.repeat(63)}"`,
      // The weak marker is case-sensitive per RFC 9110, so `w/` is not one.
      `w/"${'a'.repeat(64)}"`,
      // A list is legal per RFC 9110 and is still not a question a save asks.
      `W/"${'a'.repeat(64)}", W/"${'b'.repeat(64)}"`,
    ]) {
      expect(ifMatchHash(header)).toBeNull()
    }
  })
})
