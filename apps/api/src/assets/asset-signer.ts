import { Injectable } from '@nestjs/common'
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { ConfigService } from '../config/config.module'
import { WHOLE_NUMBER } from './variant-query'

/**
 * How long an expiry is rounded into.
 *
 * A constant rather than configuration, and that is deliberate: the rounding is
 * what keeps every mint inside one window byte-identical, which is what keeps a
 * resolved document's payload hash — and therefore its `ETag` and its Redis
 * entry — stable. An operator who lowered it below delivery's cache horizon
 * (an hour's Redis backstop plus `s-maxage=300` plus 60s of
 * `stale-while-revalidate`) would hand out links that die inside a cached page,
 * and the failure is invisible until a reader reports a broken image.
 */
export const SIGNATURE_WINDOW_SECONDS = 6 * 60 * 60

/** Separates this key from the session cookie's; `v1` is how a future scheme rotates. */
const HKDF_INFO = 'quillet.asset-signature.v1'

/** The derived key's length: HMAC-SHA256's own output size, and a comfortable key. */
const KEY_BYTES = 32

/**
 * Mints and checks the `?exp=&sig=` that opens a private asset.
 *
 * Stateless: nothing is stored, so there is no Redis command on a route that is
 * public, keyless and as hot as an `<img>` tag. The trade is that an individual
 * token cannot be revoked — flipping the asset to `public`/`private` and
 * rotating the key are the controls, and both are in the spec.
 */
@Injectable()
export class AssetSigner {
  private readonly key: Buffer

  constructor(config: ConfigService) {
    const { sessionSecret, assets } = config.get()
    // Derived rather than required, so no deployment can run without one and
    // none has to be reconfigured to get one. Derived rather than *used
    // directly*, so a flaw that leaks the session key does not hand this one
    // over with it.
    this.key = assets.signingSecret
      ? Buffer.from(assets.signingSecret, 'utf8')
      : Buffer.from(
          hkdfSync(
            'sha256',
            Buffer.from(sessionSecret, 'utf8'),
            Buffer.alloc(0),
            HKDF_INFO,
            KEY_BYTES,
          ),
        )
  }

  /** The next window boundary, plus a window: six to twelve hours of life. */
  expiryAt(now: Date = new Date()): number {
    const seconds = Math.floor(now.getTime() / 1000)
    return (
      Math.ceil(seconds / SIGNATURE_WINDOW_SECONDS) * SIGNATURE_WINDOW_SECONDS +
      SIGNATURE_WINDOW_SECONDS
    )
  }

  sign(projectId: string, assetId: string, now: Date = new Date()): { exp: number; sig: string } {
    const exp = this.expiryAt(now)
    return { exp, sig: this.signature(projectId, assetId, exp) }
  }

  /**
   * The expiry when the token is good, `null` when it is not.
   *
   * The expiry rather than a boolean because the caller owes the answer a
   * `max-age` measured against it, and asking for it twice is how the header
   * and the check come to disagree.
   *
   * Both halves are computed before either is judged: a fast path that refused
   * an expired token without comparing the signature would answer a guessed id
   * faster than an unguessed one.
   */
  verify(
    projectId: string,
    assetId: string,
    exp: unknown,
    sig: unknown,
    now: Date = new Date(),
  ): number | null {
    // A repeated parameter arrives as an array and `Number` makes it NaN; a
    // missing one is `undefined`. Neither is a token. `WHOLE_NUMBER` first,
    // the same guard `variant-query.ts` uses and for the same reason: `Number()`
    // alone takes ` 123 `, `+123`, `0x7b` and `1e3` as 123, and the signature
    // covers the normalised value, not the spelling — so each would be a
    // distinct cache entry for what is really one token.
    const expiry = typeof exp === 'string' && WHOLE_NUMBER.test(exp) ? Number(exp) : NaN
    if (!Number.isInteger(expiry)) return null
    if (typeof sig !== 'string' || sig === '') return null

    const expected = Buffer.from(this.signature(projectId, assetId, expiry), 'utf8')
    const given = Buffer.from(sig, 'utf8')
    const matches = given.length === expected.length && timingSafeEqual(given, expected)
    const live = expiry * 1000 > now.getTime()
    return matches && live ? expiry : null
  }

  private signature(projectId: string, assetId: string, exp: number): string {
    return createHmac('sha256', this.key)
      .update(`${projectId}.${assetId}.${exp}`)
      .digest('base64url')
  }
}
