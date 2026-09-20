import { createHmac } from 'node:crypto'

/** `v1` of §4.3: HMAC-SHA256 over `"<t>." + rawBody`, lower-case hex. */
export function signBody(secret: string, t: number, body: string): string {
  return createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')
}

/**
 * The `Quillet-Signature` value: the timestamp, then one `v1` per secret in
 * the order given — the current secret first, the previous one second for
 * the 24 hours after a rotate. A consumer accepts the header if any matches.
 */
export function signatureHeader(secrets: string[], t: number, body: string): string {
  return [`t=${t}`, ...secrets.map((secret) => `v1=${signBody(secret, t, body)}`)].join(',')
}

/** `t`: whole seconds, the attempt's time. */
export function unixSeconds(at: Date): number {
  return Math.floor(at.getTime() / 1000)
}
