import { createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { apiDirectory } from '../src/openapi/workspace'
import { serialiseEnvelope } from '../src/webhooks/envelope'
import { signatureHeader, signBody } from '../src/webhooks/signing'
import { VERIFY_SNIPPET } from '../src/webhooks/verify-snippet'

type Verify = (rawBody: string, header: string, secret: string) => boolean

/**
 * The snippet is TypeScript with one import, exactly as a consumer pastes it.
 * Transpiled here rather than reimplemented, so the function under test is
 * the text the dashboard shows and the README quotes — and not a twin of it.
 */
function loadSnippet(): Verify {
  const { outputText } = ts.transpileModule(VERIFY_SNIPPET, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} as { verifyQuilletSignature?: Verify } }
  new Function('require', 'module', 'exports', outputText)(require, module, module.exports)
  if (!module.exports.verifyQuilletSignature)
    throw new Error('the snippet exports no verifyQuilletSignature')
  return module.exports.verifyQuilletSignature
}

/** The §4.1 example, serialised the way the worker serialises it. */
const BODY = serialiseEnvelope({
  id: '01J7QZ3M8T5V9X2K4N6P8R0S2T',
  type: 'ping',
  project: 'acme',
  env: null,
  occurredAt: '2026-09-12T09:14:05.000Z',
  attempt: 1,
  data: {
    subscription: { id: '66f1c0b8a1b2c3d4e5f60718', name: 'Marketing site' },
    message: 'Hello from Quillet.',
  },
})

describe('signing', () => {
  it('serialises the envelope in the documented key order with no whitespace', () => {
    expect(BODY).toBe(
      '{"id":"01J7QZ3M8T5V9X2K4N6P8R0S2T","type":"ping","project":"acme","env":null,' +
        '"occurredAt":"2026-09-12T09:14:05.000Z","attempt":1,"data":{"subscription":' +
        '{"id":"66f1c0b8a1b2c3d4e5f60718","name":"Marketing site"},"message":"Hello from Quillet."}}',
    )
  })

  it('is HMAC-SHA256 over "<t>.<body>" in lower-case hex — a recorded vector', () => {
    expect(signBody('whsec_test-secret', 1757668445, BODY)).toBe(
      '12183eea803e9b263bc5c596cb3fcba94f79bc6e2dec50e1087b1bc60809eb96',
    )
    expect(signBody('whsec_test-secret', 1757668445, BODY)).toBe(
      createHmac('sha256', 'whsec_test-secret').update(`1757668445.${BODY}`).digest('hex'),
    )
  })

  it('writes one v1 per secret, the current one first', () => {
    expect(signatureHeader(['whsec_test-secret'], 1757668445, BODY)).toBe(
      't=1757668445,v1=12183eea803e9b263bc5c596cb3fcba94f79bc6e2dec50e1087b1bc60809eb96',
    )
    expect(signatureHeader(['whsec_test-secret', 'whsec_other'], 1757668445, BODY)).toBe(
      't=1757668445,v1=12183eea803e9b263bc5c596cb3fcba94f79bc6e2dec50e1087b1bc60809eb96,' +
        'v1=3d8c4307f9bc373fa2b5a5f1e999b0849f08f512b779aa989ae261514ac67848',
    )
  })
})

describe('the verification snippet', () => {
  const verify = loadSnippet()
  const now = Math.floor(Date.now() / 1000)

  it('accepts what the signer produces', () => {
    expect(verify(BODY, signatureHeader(['whsec_a'], now, BODY), 'whsec_a')).toBe(true)
  })

  it('refuses a changed byte, a wrong secret, and a t six minutes old', () => {
    const header = signatureHeader(['whsec_a'], now, BODY)
    expect(verify(BODY.replace('"attempt":1', '"attempt":2'), header, 'whsec_a')).toBe(false)
    expect(verify(BODY, header, 'whsec_b')).toBe(false)
    expect(verify(BODY, signatureHeader(['whsec_a'], now - 360, BODY), 'whsec_a')).toBe(false)
    expect(verify(BODY, 'garbage', 'whsec_a')).toBe(false)
    expect(verify(BODY, '', 'whsec_a')).toBe(false)
  })

  it('accepts the second of two v1 entries, which is what the rotate window relies on', () => {
    const header = signatureHeader(['whsec_new', 'whsec_old'], now, BODY)
    expect(verify(BODY, header, 'whsec_old')).toBe(true)
    expect(verify(BODY, header, 'whsec_new')).toBe(true)
    expect(verify(BODY, header, 'whsec_older')).toBe(false)
  })

  it('is the §4.3 text: node:crypto only, and a five-minute window', () => {
    expect(VERIFY_SNIPPET).toContain("from 'node:crypto'")
    expect(VERIFY_SNIPPET).toContain('timingSafeEqual')
    expect(VERIFY_SNIPPET).toContain('> 300')
    expect(VERIFY_SNIPPET).not.toMatch(/import .* from '(?!node:crypto')/)
  })

  it('is quoted in the README exactly, so the three copies cannot drift', () => {
    const readme = readFileSync(join(apiDirectory(), '..', '..', 'README.md'), 'utf8')
    expect(readme).toContain(VERIFY_SNIPPET.trimEnd())
  })
})
