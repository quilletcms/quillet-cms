import { createHmac, hkdfSync } from 'node:crypto'
import { AssetSigner, SIGNATURE_WINDOW_SECONDS } from '../src/assets/asset-signer'

const PROJECT = '65f0000000000000000000aa'
const ASSET = 'b'.repeat(26)

/** A `ConfigService` is a class with a `get()`; the signer reads two fields off it. */
function signerWith(sessionSecret: string, signingSecret: string | null = null): AssetSigner {
  return new AssetSigner({
    get: () => ({ sessionSecret, assets: { signingSecret } }),
  } as never)
}

const signer = signerWith('a-session-secret-of-at-least-32-chars')

describe('the window', () => {
  it('mints the identical token twice inside one window', () => {
    const early = new Date('2026-09-14T00:00:01.000Z')
    const late = new Date('2026-09-14T05:59:59.000Z')
    expect(signer.sign(PROJECT, ASSET, early)).toEqual(signer.sign(PROJECT, ASSET, late))
  })

  it('mints a different token either side of a boundary', () => {
    const before = new Date('2026-09-14T05:59:59.000Z')
    const after = new Date('2026-09-14T06:00:01.000Z')
    expect(signer.sign(PROJECT, ASSET, before)).not.toEqual(signer.sign(PROJECT, ASSET, after))
  })

  it('always leaves between one and two windows of life', () => {
    for (const minute of [0, 1, 137, 359]) {
      const now = new Date(Date.UTC(2026, 8, 14, 0, minute, 0))
      const { exp } = signer.sign(PROJECT, ASSET, now)
      const left = exp - Math.floor(now.getTime() / 1000)
      expect(left).toBeGreaterThanOrEqual(SIGNATURE_WINDOW_SECONDS)
      expect(left).toBeLessThanOrEqual(SIGNATURE_WINDOW_SECONDS * 2)
    }
  })
})

describe('verification', () => {
  const now = new Date('2026-09-14T00:00:00.000Z')

  it('answers with the expiry for a good token', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, String(exp), sig, now)).toBe(exp)
  })

  it('refuses a tampered signature', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    const flipped = `${sig.slice(0, -1)}${sig.endsWith('A') ? 'B' : 'A'}`
    expect(signer.verify(PROJECT, ASSET, String(exp), flipped, now)).toBeNull()
  })

  it('refuses a stretched expiry', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, String(exp + 3600), sig, now)).toBeNull()
  })

  it('refuses a token for another asset, and for another project', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, 'c'.repeat(26), String(exp), sig, now)).toBeNull()
    expect(signer.verify('65f0000000000000000000bb', ASSET, String(exp), sig, now)).toBeNull()
  })

  it('refuses an expired token', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    const later = new Date((exp + 1) * 1000)
    expect(signer.verify(PROJECT, ASSET, String(exp), sig, later)).toBeNull()
  })

  it('refuses a missing, repeated or unparseable parameter', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, undefined, sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, String(exp), undefined, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, [String(exp)], sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, 'soon', sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, String(exp), '', now)).toBeNull()
  })

  /**
   * `Number()` alone would take every one of these as the same integer: not a
   * forgery risk, since the signature covers the normalised value, but each
   * spelling is a distinct cache entry for what is really one token.
   */
  it('refuses an exp spelled any way other than plain digits', () => {
    const { exp, sig } = signer.sign(PROJECT, ASSET, now)
    expect(signer.verify(PROJECT, ASSET, ` ${exp} `, sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, `+${exp}`, sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, `0x${exp.toString(16)}`, sig, now)).toBeNull()
    expect(signer.verify(PROJECT, ASSET, `${exp}e0`, sig, now)).toBeNull()
  })
})

describe('the key', () => {
  const now = new Date('2026-09-14T00:00:00.000Z')

  /**
   * A golden vector, not a shape check: it recomputes the whole derivation —
   * HKDF-SHA256, no salt, the `quillet.asset-signature.v1` info string, 32
   * bytes — independently of `asset-signer.ts`, using constants written out
   * here rather than imported from it. Importing them would make the test
   * agree with whatever the module says, which is exactly the hole this
   * closes: a `sig` is only 43 base64url characters, so an assertion that it
   * merely *excludes* the session secret's own ~50-character encoding passes
   * for `this.key = Buffer.from(sessionSecret, 'utf8')` too — a dropped HKDF
   * with every other test still green.
   */
  it('derives the key by HKDF from the session secret, not by using it directly', () => {
    const secret = 'a-session-secret-of-at-least-32-chars'
    const derivedKey = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(secret, 'utf8'),
        Buffer.alloc(0),
        'quillet.asset-signature.v1',
        32,
      ),
    )
    const { exp, sig } = signerWith(secret).sign(PROJECT, ASSET, now)
    expect(sig).toBe(
      createHmac('sha256', derivedKey).update(`${PROJECT}.${ASSET}.${exp}`).digest('base64url'),
    )
    expect(sig).not.toBe(
      createHmac('sha256', Buffer.from(secret, 'utf8'))
        .update(`${PROJECT}.${ASSET}.${exp}`)
        .digest('base64url'),
    )
  })

  it('differs when the session secret differs', () => {
    const one = signerWith('a-session-secret-of-at-least-32-chars').sign(PROJECT, ASSET, now)
    const two = signerWith('a-different-secret-of-at-least-32-ch').sign(PROJECT, ASSET, now)
    expect(one.sig).not.toBe(two.sig)
  })

  it('is overridden by ASSET_SIGNING_SECRET', () => {
    const derived = signerWith('a-session-secret-of-at-least-32-chars').sign(PROJECT, ASSET, now)
    const overridden = signerWith(
      'a-session-secret-of-at-least-32-chars',
      'an-asset-signing-secret-of-32-chars-',
    ).sign(PROJECT, ASSET, now)
    expect(overridden.sig).not.toBe(derived.sig)
  })
})
