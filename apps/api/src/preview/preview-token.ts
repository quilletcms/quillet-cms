import { Injectable } from '@nestjs/common'
import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto'
import { ConfigService } from '../config/config.module'

/** What a preview token is spelled with, so nothing else can be mistaken for one. */
export const PREVIEW_TOKEN_PREFIX = 'qp_'

/**
 * Fifteen minutes, from the mint and **not rounded** (§4).
 *
 * The asset signer rounds its expiry into six-hour windows so every mint
 * inside one window is byte-identical, which is what keeps a resolved
 * document's hash — and therefore its ETag and its Redis entry — stable. A
 * preview is the opposite case: it is never cached anywhere, and a token that
 * was stable would be a token two editors could share without noticing.
 */
export const PREVIEW_TOKEN_TTL_SECONDS = 900

/**
 * Separates this key from the asset signer's and from the session cookie's.
 *
 * The same derivation as `AssetSigner`, with its own `info`, so the two keys
 * differ: a flaw that leaked one does not hand over the other, and an asset
 * signature cannot be presented as a preview token. `v1` is how a future
 * scheme rotates.
 */
export const PREVIEW_HKDF_INFO = 'quillet.preview-token.v1'

/** The derived key's length: HMAC-SHA256's own output size. */
const KEY_BYTES = 32

/** base64url with no padding, which is what `digest('base64url')` produces. */
const BASE64URL = /^[A-Za-z0-9_-]+$/

/** A 24-character hex ObjectId, as the canonical string spells one. */
const OBJECT_ID = /^[0-9a-f]{24}$/

/** Digits only: `Number` alone takes ` 12 `, `+12`, `0x0c` and `1e3` as 12. */
const WHOLE_NUMBER = /^\d+$/

/** The one document, in the one locale, of the one environment a token opens. */
export type PreviewScope = {
  projectId: string
  envId: string
  key: string
  locale: string
}

export type MintedPreviewToken = { token: string; exp: number }

/**
 * Mints and checks the `?preview=` that opens a draft (§4).
 *
 * Stateless: nothing is stored, so a token cannot be revoked one at a time —
 * fifteen minutes is the control, and rotating `SESSION_SECRET` is the other.
 * That is the whole trade, and it is what lets the delivery API check a token
 * without a database read on a public route.
 *
 * It is not a credential for the management API and it does not replace the
 * delivery key: a preview read needs both (§2).
 */
@Injectable()
export class PreviewTokenSigner {
  private readonly key: Buffer

  constructor(config: ConfigService) {
    this.key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(config.get().sessionSecret, 'utf8'),
        Buffer.alloc(0),
        PREVIEW_HKDF_INFO,
        KEY_BYTES,
      ),
    )
  }

  mint(scope: PreviewScope, now: Date = new Date()): MintedPreviewToken {
    const exp = Math.floor(now.getTime() / 1000) + PREVIEW_TOKEN_TTL_SECONDS
    const payload = canonical(scope, exp)
    const encoded = Buffer.from(payload, 'utf8').toString('base64url')
    return { token: `${PREVIEW_TOKEN_PREFIX}${encoded}.${this.signature(payload)}`, exp }
  }

  /**
   * The scope the token names, or `null`.
   *
   * `null` for expired, for a signature that does not match and for anything
   * that is not this grammar alike — the caller has one sentence for all three
   * (§6), and a richer return value here would be an oracle somebody would
   * eventually put in a log line.
   *
   * Everything is computed before anything is judged: a fast path that refused
   * an expired token without comparing the signature would answer a guessed
   * scope faster than an unguessed one.
   */
  verify(token: unknown, now: Date = new Date()): (PreviewScope & { exp: number }) | null {
    const parsed = parse(token)
    if (!parsed) return null

    const expected = Buffer.from(this.signature(parsed.payload), 'utf8')
    const given = Buffer.from(parsed.signature, 'utf8')
    const matches = given.length === expected.length && timingSafeEqual(given, expected)
    const live = parsed.scope.exp * 1000 > now.getTime()
    return matches && live ? parsed.scope : null
  }

  private signature(payload: string): string {
    return createHmac('sha256', this.key).update(payload).digest('base64url')
  }
}

/** The one spelling of a payload, used to sign and to compare (§4). */
function canonical(scope: PreviewScope, exp: number): string {
  return `${scope.projectId}.${scope.envId}.${scope.key}.${scope.locale}.${exp}`
}

/**
 * The token pulled apart, or `null` — strictly, and with no lookup.
 *
 * **The key is taken from the middle, not by splitting into five.** A key's
 * grammar (`key.util.ts`'s `SEGMENT`) allows a dot, so `docs/v1.2/notes` is an
 * ordinary key and a five-way split would read it as three fields. The two ids
 * are hex and the locale and the expiry hold no dot, so two fields from the
 * left and two from the right are unambiguous and the rest is the key.
 */
function parse(
  token: unknown,
): { payload: string; signature: string; scope: PreviewScope & { exp: number } } | null {
  if (typeof token !== 'string' || !token.startsWith(PREVIEW_TOKEN_PREFIX)) return null
  const parts = token.slice(PREVIEW_TOKEN_PREFIX.length).split('.')
  if (parts.length !== 2) return null
  const [encoded, signature] = parts
  if (!BASE64URL.test(encoded) || !BASE64URL.test(signature)) return null

  const payload = Buffer.from(encoded, 'base64url').toString('utf8')
  // Round-tripped, so a payload that is not canonical base64url — trailing
  // bits, an alphabet slip — cannot decode to something that verifies.
  if (Buffer.from(payload, 'utf8').toString('base64url') !== encoded) return null

  const fields = payload.split('.')
  if (fields.length < 5) return null
  const [projectId, envId] = fields
  const exp = fields[fields.length - 1]
  const locale = fields[fields.length - 2]
  const key = fields.slice(2, fields.length - 2).join('.')
  if (!OBJECT_ID.test(projectId) || !OBJECT_ID.test(envId)) return null
  const LOCALE = /^[a-z]{2,3}-(?:[A-Z]{2}|\d{3})$/
  if (key === '' || !WHOLE_NUMBER.test(exp)) return null
  if (!LOCALE.test(locale) || !Number.isSafeInteger(Number(exp))) return null

  return {
    payload,
    signature,
    scope: { projectId, envId, key, locale, exp: Number(exp) },
  }
}
