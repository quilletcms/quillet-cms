import { createHash } from 'node:crypto'
import { verifierMatches } from '../src/auth/oauth-server/pkce'

/**
 * PKCE with `S256` (RFC 7636, design §10): what proves the token request came
 * from the client that started the flow, since a public client has no secret.
 */
describe('verifierMatches', () => {
  // RFC 7636 Appendix B.
  const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
  const challenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM'

  it('accepts the verifier behind the challenge', () => {
    expect(verifierMatches(verifier, challenge)).toBe(true)
  })

  it('refuses any other verifier, and the challenge itself presented as one', () => {
    expect(verifierMatches(verifier.slice(0, -1) + 'Y', challenge)).toBe(false)
    expect(verifierMatches(challenge, challenge)).toBe(false)
  })

  /**
   * `plain` is the method where the verifier *is* the challenge; this server
   * never offers it, so a client that sends what it would have sent fails.
   */
  it('is not the plain method', () => {
    expect(verifierMatches(verifier, verifier)).toBe(false)
  })

  it('holds the verifier to 43–128 characters of the RFC alphabet', () => {
    const hashOf = (v: string) => createHash('sha256').update(v).digest('base64url')
    for (const ok of ['a'.repeat(43), 'A-._~'.repeat(20) + 'z'.repeat(28)]) {
      expect(verifierMatches(ok, hashOf(ok))).toBe(true)
    }
    for (const bad of [
      'a'.repeat(42),
      'a'.repeat(129),
      'a'.repeat(42) + '+',
      'a'.repeat(42) + ' ',
    ]) {
      expect(verifierMatches(bad, hashOf(bad))).toBe(false)
    }
  })

  it('answers false for a challenge of the wrong length rather than throwing', () => {
    expect(verifierMatches(verifier, '')).toBe(false)
    expect(verifierMatches(verifier, challenge + 'A')).toBe(false)
  })
})
