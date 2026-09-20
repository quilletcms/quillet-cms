import { createHmac, hkdfSync } from 'node:crypto'
import { AssetSigner } from '../src/assets/asset-signer'
import type { ConfigService } from '../src/config/config.module'
import type { AppConfig } from '../src/config/config.schema'
import {
  PREVIEW_HKDF_INFO,
  PREVIEW_TOKEN_TTL_SECONDS,
  PreviewTokenSigner,
  type PreviewScope,
} from '../src/preview/preview-token'

/** Thirty-two characters, which is the floor `config.schema.ts` holds it to. */
const SESSION_SECRET = 'a-test-session-secret-of-32-chars'

/** A `ConfigService` that answers exactly what these two signers read. */
function configOf(overrides: Partial<AppConfig> = {}): ConfigService {
  return {
    get: () =>
      ({
        sessionSecret: SESSION_SECRET,
        assets: { signingSecret: null, imageWidths: [320] },
        ...overrides,
      }) as AppConfig,
  } as ConfigService
}

const SCOPE: PreviewScope = {
  projectId: '6aa1ffdd3469a49719765199',
  envId: '6aa1ffdd3469a4971976519a',
  key: 'landing/hero',
  locale: 'en-US',
}

/** 2026-09-20T09:00:00.000Z, so `exp` is a number this file can write down. */
const NOW = new Date('2026-09-20T09:00:00.000Z')
const NOW_SECONDS = Math.floor(NOW.getTime() / 1000)

describe('PreviewTokenSigner', () => {
  const signer = new PreviewTokenSigner(configOf())

  it('mints the grammar the spec writes down', () => {
    const { token, exp } = signer.mint(SCOPE, NOW)

    expect(exp).toBe(NOW_SECONDS + PREVIEW_TOKEN_TTL_SECONDS)
    expect(PREVIEW_TOKEN_TTL_SECONDS).toBe(900)
    expect(token.startsWith('qp_')).toBe(true)

    const [payload, signature] = token.slice(3).split('.')
    expect(token.slice(3).split('.')).toHaveLength(2)
    // base64url, unpadded, both halves.
    expect(payload).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(signature).toMatch(/^[A-Za-z0-9_-]+$/)

    // The payload is the canonical string, and nothing else.
    expect(Buffer.from(payload, 'base64url').toString('utf8')).toBe(
      `${SCOPE.projectId}.${SCOPE.envId}.${SCOPE.key}.${SCOPE.locale}.${exp}`,
    )

    // And the signature is an HMAC under the derived key over that string —
    // written out here rather than taken from the class, so a change to the
    // derivation cannot pass by changing both sides at once.
    const key = Buffer.from(
      hkdfSync(
        'sha256',
        Buffer.from(SESSION_SECRET, 'utf8'),
        Buffer.alloc(0),
        PREVIEW_HKDF_INFO,
        32,
      ),
    )
    expect(signature).toBe(
      createHmac('sha256', key)
        .update(`${SCOPE.projectId}.${SCOPE.envId}.${SCOPE.key}.${SCOPE.locale}.${exp}`)
        .digest('base64url'),
    )
  })

  it('does not round the expiry, unlike the asset signer', () => {
    const a = signer.mint(SCOPE, new Date('2026-09-20T09:00:00.000Z')).exp
    const b = signer.mint(SCOPE, new Date('2026-09-20T09:00:01.000Z')).exp
    // One second later is one second later: a preview must not be cache-stable,
    // which is exactly what the asset signer's rounding buys and this must not.
    expect(b - a).toBe(1)
  })

  it('verifies what it minted, and answers the scope back', () => {
    const { token, exp } = signer.mint(SCOPE, NOW)
    expect(signer.verify(token, NOW)).toEqual({ ...SCOPE, exp })
  })

  it('verifies a key that holds a dot, because the grammar allows one', () => {
    // `SEGMENT` in key.util.ts is /^[a-z0-9][a-z0-9._-]*$/, so the canonical
    // string's own separator can appear inside the key. Parsing takes two
    // fields from the left and two from the right and joins the middle.
    const dotted = { ...SCOPE, key: 'docs/v1.2/release.notes' }
    const { token, exp } = signer.mint(dotted, NOW)
    expect(signer.verify(token, NOW)).toEqual({ ...dotted, exp })
  })

  it('refuses an expired token at the second it expires', () => {
    const { token, exp } = signer.mint(SCOPE, NOW)
    const lastGoodMs = exp * 1000 - 1
    expect(signer.verify(token, new Date(lastGoodMs))).not.toBeNull()
    expect(signer.verify(token, new Date(exp * 1000))).toBeNull()
    expect(signer.verify(token, new Date(exp * 1000 + 1))).toBeNull()
  })

  it('refuses a tampered payload, a tampered signature and a swapped half', () => {
    const { token } = signer.mint(SCOPE, NOW)
    const [payload, signature] = token.slice(3).split('.')

    // The scope rewritten, the signature kept.
    const other = Buffer.from(
      `${SCOPE.projectId}.${SCOPE.envId}.landing/other.${SCOPE.locale}.${NOW_SECONDS + 900}`,
      'utf8',
    ).toString('base64url')
    expect(signer.verify(`qp_${other}.${signature}`, NOW)).toBeNull()

    // One character of the signature.
    const flipped = signature.slice(0, -1) + (signature.endsWith('A') ? 'B' : 'A')
    expect(signer.verify(`qp_${payload}.${flipped}`, NOW)).toBeNull()

    // The halves the other way round.
    expect(signer.verify(`qp_${signature}.${payload}`, NOW)).toBeNull()
  })

  it('refuses everything that is not this grammar', () => {
    const { token } = signer.mint(SCOPE, NOW)
    const [payload, signature] = token.slice(3).split('.')
    for (const bad of [
      undefined,
      null,
      42,
      ['a', 'b'],
      '',
      'qp_',
      'qp_.',
      token.slice(3), // no prefix
      `qt_${payload}.${signature}`, // a personal token's prefix
      `qp_${payload}`, // no signature
      `qp_${payload}.${signature}.${signature}`, // a third part
      `qp_${payload}.${signature}=`, // padded
      `qp_${payload}.${signature}+`, // base64, not base64url
      `qp_${Buffer.from('only.three.fields', 'utf8').toString('base64url')}.${signature}`,
      `qp_${Buffer.from(
        `${SCOPE.projectId}.${SCOPE.envId}.k.${SCOPE.locale}.not-a-number`,
        'utf8',
      ).toString('base64url')}.${signature}`,
      // A locale that fails the grammar's LOCALE guard.
      `qp_${Buffer.from(
        `${SCOPE.projectId}.${SCOPE.envId}.k.en.US.${NOW_SECONDS + 900}`,
        'utf8',
      ).toString('base64url')}.${signature}`,
      // An `exp` that is all digits but not a safe integer.
      `qp_${Buffer.from(
        `${SCOPE.projectId}.${SCOPE.envId}.k.${SCOPE.locale}.99999999999999999999`,
        'utf8',
      ).toString('base64url')}.${signature}`,
    ]) {
      expect(signer.verify(bad as unknown, NOW)).toBeNull()
    }
  })

  it('does not accept an asset signature, because the `info` differs', () => {
    const assets = new AssetSigner(configOf())
    const { exp, sig } = assets.sign(SCOPE.projectId, 'dtvjcecnm6oavf6hxet3z5klky', NOW)
    const payload = Buffer.from(
      `${SCOPE.projectId}.${SCOPE.envId}.${SCOPE.key}.${SCOPE.locale}.${exp}`,
      'utf8',
    ).toString('base64url')
    expect(signer.verify(`qp_${payload}.${sig}`, NOW)).toBeNull()

    // And the converse: a preview signature does not verify as an asset one.
    const { token: preview, exp: previewExp } = signer.mint(SCOPE, NOW)
    const previewSignature = preview.slice(3).split('.')[1]
    expect(
      assets.verify(
        SCOPE.projectId,
        'dtvjcecnm6oavf6hxet3z5klky',
        String(previewExp),
        previewSignature,
      ),
    ).toBeNull()

    // And the two keys are genuinely different keys, not merely two uses of one.
    const other = new PreviewTokenSigner(configOf()).mint(SCOPE, NOW).token
    expect(other).toBe(preview) // deterministic under one secret …
    const elsewhere = new PreviewTokenSigner(
      configOf({ sessionSecret: 'another-test-session-secret-32ch' }),
    ).mint(SCOPE, NOW).token
    expect(elsewhere).not.toBe(preview) // … and bound to it
  })

  it('never puts the token in the error path, because there is no error path', () => {
    // `verify` answers `null`, never throws and never returns a reason: one
    // sentence for expired, wrong scope and malformed alike (§6) starts here,
    // so no caller can accidentally have something more specific to say.
    expect(() => signer.verify('qp_!!!.!!!', NOW)).not.toThrow()
    expect(signer.verify('qp_!!!.!!!', NOW)).toBeNull()
  })
})
