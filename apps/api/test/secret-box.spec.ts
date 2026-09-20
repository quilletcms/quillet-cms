import { randomBytes } from 'node:crypto'
import { SecretBox, SecretBoxError } from '../src/webhooks/secret-box'

describe('SecretBox', () => {
  const key = randomBytes(32)
  const box = new SecretBox(key)
  const aad = '66f1c0b8a1b2c3d4e5f60718'

  it('refuses a key that is not 32 bytes', () => {
    expect(() => new SecretBox(randomBytes(16))).toThrow(/32 bytes/)
  })

  it('round-trips, and never produces the same ciphertext twice', () => {
    const secret = 'whsec_' + randomBytes(32).toString('base64url')
    const sealed = box.seal(secret, aad)
    expect(box.open(sealed, aad)).toBe(secret)
    expect(box.seal(secret, aad)).not.toBe(sealed) // a fresh IV every time
  })

  it('prefixes the key version, so a later key can re-encrypt rows under v2', () => {
    expect(box.seal('x', aad)).toMatch(/^v1\.[A-Za-z0-9+/]+=*$/)
    expect(() => box.open('v2.AAAA', aad)).toThrow(SecretBoxError)
    expect(() => box.open('not sealed at all', aad)).toThrow(SecretBoxError)
  })

  it('refuses a tampered ciphertext', () => {
    const sealed = box.seal('whsec_secret', aad)
    const bytes = Buffer.from(sealed.slice(3), 'base64')
    bytes[12] ^= 0x01 // the first byte of the ciphertext
    expect(() => box.open(`v1.${bytes.toString('base64')}`, aad)).toThrow(SecretBoxError)
  })

  it('refuses a ciphertext copied to another row', () => {
    // The subscription id is the additional authenticated data: the bytes are
    // intact, but they were sealed for a different row.
    const sealed = box.seal('whsec_secret', aad)
    expect(() => box.open(sealed, '000000000000000000000000')).toThrow(SecretBoxError)
  })

  it('refuses a ciphertext sealed under another key', () => {
    const sealed = new SecretBox(randomBytes(32)).seal('whsec_secret', aad)
    expect(() => box.open(sealed, aad)).toThrow(SecretBoxError)
  })
})
