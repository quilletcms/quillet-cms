import { randomBytes } from 'node:crypto'

/** RFC 4648 base32, lower-cased: 26 of these hold 128 bits with no padding. */
const ALPHABET = 'abcdefghijklmnopqrstuvwxyz234567'

/**
 * The grammar of an asset id, and the only thing the delivery route reads
 * before it looks anything up: a segment that does not match is a 404 rather
 * than a query. Twenty-six characters of this alphabet can never spell `list`
 * or `content`, and cannot be mistaken for a 24-hex ObjectId.
 */
export const ASSET_ID_PATTERN = /^[a-z2-7]{26}$/

/** 16 random bytes, so a URL says nothing about the file it names. */
export function newAssetId(): string {
  const bytes = randomBytes(16)
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += ALPHABET[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31]
  return out
}

export function isAssetId(value: unknown): value is string {
  return typeof value === 'string' && ASSET_ID_PATTERN.test(value)
}
