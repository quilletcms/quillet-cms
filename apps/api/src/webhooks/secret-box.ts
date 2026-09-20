import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

/** The key version in front of every ciphertext. A rotation tool would write `v2`. */
const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BYTES = 16
const KEY_BYTES = 32

/** A ciphertext that will not open: tampered, sealed for another row, or under another key. */
export class SecretBoxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SecretBoxError'
  }
}

/**
 * AES-256-GCM under `WEBHOOK_SECRET_KEY`, for the one secret the server has to
 * be able to read back (§2, §7.1).
 *
 * An API key's secret is hashed because the server only ever verifies it; a
 * webhook secret is what the server *signs with*, so it is encrypted and
 * decrypted on every delivery. The additional authenticated data is the
 * subscription id, so a ciphertext copied from one row to another fails to
 * open rather than quietly signing for the wrong endpoint.
 */
export class SecretBox {
  constructor(private readonly key: Buffer) {
    if (key.length !== KEY_BYTES)
      throw new Error(`SecretBox needs a key of exactly ${KEY_BYTES} bytes`)
  }

  seal(plain: string, aad: string): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    cipher.setAAD(Buffer.from(aad, 'utf8'))
    const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return `${VERSION}.${Buffer.concat([iv, ciphertext, cipher.getAuthTag()]).toString('base64')}`
  }

  open(sealed: string, aad: string): string {
    if (!sealed.startsWith(`${VERSION}.`)) throw new SecretBoxError('not a v1 ciphertext')
    const bytes = Buffer.from(sealed.slice(VERSION.length + 1), 'base64')
    if (bytes.length < IV_BYTES + TAG_BYTES) throw new SecretBoxError('ciphertext too short')
    const iv = bytes.subarray(0, IV_BYTES)
    const tag = bytes.subarray(bytes.length - TAG_BYTES)
    const ciphertext = bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)
    const decipher = createDecipheriv('aes-256-gcm', this.key, iv)
    decipher.setAAD(Buffer.from(aad, 'utf8'))
    decipher.setAuthTag(tag)
    try {
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8')
    } catch {
      // Node says "Unsupported state or unable to authenticate data" for every
      // way the tag can fail to verify; one class for all of them.
      throw new SecretBoxError('the ciphertext did not authenticate')
    }
  }
}
