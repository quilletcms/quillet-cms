import type { LookupAddress, LookupOptions } from 'node:dns'
import { isIP, isIPv4, isIPv6 } from 'node:net'
import type { DnsResolver } from './dns-resolver'

export const MAX_URL_LENGTH = 2048

// The `url` field's sentences (§9.2).
export const ENTER_URL = 'Enter a URL.'
export const HTTPS_ONLY = 'Use an https:// URL.'
export const HTTP_OR_HTTPS = 'Use an http:// or https:// URL.'
export const NO_USERINFO = 'Do not put a username or password in the URL.'
export const URL_TOO_LONG = `Use at most ${MAX_URL_LENGTH} characters.`
export const PRIVATE_ADDRESS =
  'This host resolves to a private address, which webhooks cannot reach.'
export const UNRESOLVED_HOST = 'This host could not be resolved.'

export type UrlCheck = { ok: true; url: URL; host: string } | { ok: false; sentence: string }

export type EgressOptions = { allowHttp: boolean; allowPrivateNetworks: boolean }

/** A name that would connect to the resolver's own machine; refused without a lookup. */
export function isLocalhostName(host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '')
  return name === 'localhost' || name.endsWith('.localhost')
}

/**
 * What the string looked like when it was saved (§7.2): scheme, userinfo,
 * length, and a literal or localhost that is refused without a lookup.
 * Whether a *name* resolves somewhere private is the lookup's question —
 * `WebhookHttpClient.resolveForSave` at the form, `guardedLookup` at the socket.
 */
export function checkWebhookUrl(raw: string, options: EgressOptions): UrlCheck {
  const text = raw.trim()
  const scheme = options.allowHttp ? HTTP_OR_HTTPS : HTTPS_ONLY
  if (text === '') return { ok: false, sentence: ENTER_URL }
  if (text.length > MAX_URL_LENGTH) return { ok: false, sentence: URL_TOO_LONG }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, sentence: scheme }
  }
  const allowed = options.allowHttp ? ['https:', 'http:'] : ['https:']
  if (!allowed.includes(url.protocol) || url.hostname === '') return { ok: false, sentence: scheme }
  if (url.username !== '' || url.password !== '') return { ok: false, sentence: NO_USERINFO }
  // `new URL` keeps the brackets on an IPv6 literal; nothing below wants them.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1')
  if (!options.allowPrivateNetworks) {
    if (isLocalhostName(host)) return { ok: false, sentence: PRIVATE_ADDRESS }
    if (isIP(host) && isBlockedAddress(host)) return { ok: false, sentence: PRIVATE_ADDRESS }
  }
  return { ok: true, url, host }
}

function parseIPv4(text: string): [number, number, number, number] | null {
  if (!isIPv4(text)) return null
  const [a, b, c, d] = text.split('.').map(Number)
  return [a, b, c, d]
}

/** Eight 16-bit groups, with `::` expanded and a dotted-quad tail folded in. */
function parseIPv6(text: string): number[] | null {
  const bare = text.split('%')[0]
  if (!isIPv6(bare)) return null
  const expand = (part: string): number[] =>
    part === ''
      ? []
      : part.split(':').flatMap((group) => {
          if (group.includes('.')) {
            const v4 = parseIPv4(group)
            return v4 ? [(v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]] : [Number.NaN]
          }
          return [Number.parseInt(group, 16)]
        })
  const halves = bare.split('::')
  if (halves.length > 2) return null
  const left = expand(halves[0])
  const right = halves.length === 2 ? expand(halves[1]) : []
  if ([...left, ...right].some(Number.isNaN)) return null
  const missing = 8 - left.length - right.length
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null
  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

/** The v4 classes of §7.2. `a >= 224` is multicast and everything after it. */
function isBlockedIPv4([a, b, c]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && c === 0) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) ||
    a >= 224
  )
}

/**
 * Whether an address is one a webhook may not reach (§7.2). An IPv4-mapped or
 * NAT64 address is checked as the IPv4 it embeds. Anything that is not an
 * address at all is refused: what cannot be classified cannot be allowed.
 */
export function isBlockedAddress(address: string): boolean {
  const v4 = parseIPv4(address)
  if (v4) return isBlockedIPv4(v4)
  const g = parseIPv6(address)
  if (!g) return true
  const embedded = (): number[] => [g[6] >> 8, g[6] & 0xff, g[7] >> 8, g[7] & 0xff]
  if (g.every((group) => group === 0)) return true // ::
  if (g.slice(0, 7).every((group) => group === 0) && g[7] === 1) return true // ::1
  if ((g[0] & 0xfe00) === 0xfc00) return true // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true // fe80::/10
  if (g.slice(0, 5).every((group) => group === 0) && g[5] === 0xffff)
    return isBlockedIPv4(embedded())
  if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((group) => group === 0)) {
    return isBlockedIPv4(embedded())
  }
  return false
}

/** Thrown by the lookup, so the attempt can name the reason (§6.4). */
export class BlockedAddressError extends Error {
  readonly code = 'EBLOCKED'
  constructor(hostname: string) {
    super(`${hostname} resolves to an address webhooks cannot reach`)
    this.name = 'BlockedAddressError'
  }
}

export type LookupCallback = (
  err: NodeJS.ErrnoException | null,
  address?: string | LookupAddress[],
  family?: number,
) => void
export type LookupFn = (hostname: string, options: LookupOptions, callback: LookupCallback) => void

/**
 * The check pinned to the socket (§7.2): resolve every address, refuse if any
 * of them is blocked — a name that resolves to one public and one private
 * address is a rebinding attempt, not a mixed host — and hand undici the
 * first. There is no window between "checked" and "connected" for a DNS
 * answer to change in, which is the reason the package is adopted at all.
 */
export function guardedLookup(resolver: DnsResolver, allowPrivateNetworks: boolean): LookupFn {
  return (hostname, options, callback) => {
    if (!allowPrivateNetworks && isLocalhostName(hostname)) {
      callback(new BlockedAddressError(hostname))
      return
    }
    resolver.lookup(hostname, { all: true, order: 'verbatim' }, (err, addresses) => {
      if (err) {
        callback(err)
        return
      }
      if (addresses.length === 0) {
        callback(
          Object.assign(new Error(`getaddrinfo ENOTFOUND ${hostname}`), { code: 'ENOTFOUND' }),
        )
        return
      }
      if (!allowPrivateNetworks && addresses.some((entry) => isBlockedAddress(entry.address))) {
        callback(new BlockedAddressError(hostname))
        return
      }
      if (options.all) {
        callback(null, addresses)
        return
      }
      callback(null, addresses[0].address, addresses[0].family)
    })
  }
}
