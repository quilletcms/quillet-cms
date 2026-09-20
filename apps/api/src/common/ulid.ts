import { randomBytes } from 'node:crypto'

/**
 * Crockford's base32: digits, then the letters with I, L, O and U left out.
 * Ascending in ASCII, which is what lets a string comparison order ids by time.
 */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

/** The delivery id's grammar (§3.2). Upper-case only; the encoder never emits lower. */
export const ULID_PATTERN = /^[0-9A-HJKMNP-TV-Z]{26}$/

const TIME_CHARS = 10
const RANDOM_CHARS = 16
const RANDOM_BYTES = 10

/**
 * A ULID: 48 bits of millisecond timestamp, 80 bits of randomness, 26
 * characters of Crockford base32.
 *
 * Written here rather than taken from a package because it is thirty lines,
 * and because the one property that matters — the timestamp is the most
 * significant part, so ids sort by the moment they were made — is worth being
 * able to read. Not monotonic within a millisecond: two ids made in the same
 * one sort either way, and nothing here depends on that.
 */
export function newUlid(now: number = Date.now()): string {
  const chars = new Array<string>(TIME_CHARS + RANDOM_CHARS)
  let time = now
  for (let i = TIME_CHARS - 1; i >= 0; i--) {
    chars[i] = ALPHABET[time % 32]
    time = Math.floor(time / 32)
  }
  // Ten random bytes are 80 bits, which is 16 characters of 5 bits exactly.
  let random = BigInt(`0x${randomBytes(RANDOM_BYTES).toString('hex')}`)
  for (let i = TIME_CHARS + RANDOM_CHARS - 1; i >= TIME_CHARS; i--) {
    chars[i] = ALPHABET[Number(random & 31n)]
    random >>= 5n
  }
  return chars.join('')
}

/** Whether `value` is a string this module could have produced. */
export function isUlid(value: unknown): value is string {
  return typeof value === 'string' && ULID_PATTERN.test(value)
}
