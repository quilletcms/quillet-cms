import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * A code verifier as RFC 7636 §4.1 defines one: 43 to 128 characters of
 * `[A-Z] / [a-z] / [0-9] / "-" / "." / "_" / "~"`.
 *
 * Held to it rather than hashing whatever arrives, because the floor is what
 * makes the verifier unguessable — 43 characters is 256 bits — and a client
 * sending less is a client whose PKCE protects nothing.
 */
const VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/

/**
 * Whether `verifier` is the one behind `challenge` under `S256`:
 * `BASE64URL(SHA256(ASCII(verifier))) === challenge` (RFC 7636 §4.6).
 *
 * The only method there is (design §10). `plain`, where the verifier *is* the
 * challenge, would let anyone who saw the authorization request — in a log, a
 * browser history, a referrer — redeem the code, which is what PKCE exists to
 * stop. Compared in constant time: the challenge is not a secret, but the
 * comparison costs nothing to do properly and leaves nothing to reason about.
 * A challenge of the wrong length is a mismatch, not an exception.
 */
export function verifierMatches(verifier: string, challenge: string): boolean {
  if (typeof verifier !== 'string' || !VERIFIER.test(verifier)) return false
  if (typeof challenge !== 'string') return false
  const computed = Buffer.from(createHash('sha256').update(verifier, 'ascii').digest('base64url'))
  const expected = Buffer.from(challenge)
  return computed.length === expected.length && timingSafeEqual(computed, expected)
}
