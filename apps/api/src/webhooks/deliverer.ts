import { Injectable } from '@nestjs/common'
import { performance } from 'node:perf_hooks'
import type { Response } from 'undici'
import { ConfigService } from '../config/config.module'
import { BlockedAddressError } from './egress-guard'
import { WebhookHttpClient } from './http-client'
import { readCapped, READ_CAP_BYTES, STORED_BYTES, truncateUtf8 } from './truncate'

// The §6.4 sentences: one a person can act on, chosen from what the failure was.
export const PRIVATE_ADDRESS_AT_DELIVERY =
  'The host resolves to a private address, which webhooks cannot reach.'
export const UNRESOLVED_HOST_AT_DELIVERY = 'The host could not be resolved.'
export const CONNECTION_REFUSED = 'The connection was refused.'
export const UNREADABLE_RESPONSE = 'The response could not be read.'
export const CONNECTION_FAILED = 'The connection failed.'
export const timeoutSentence = (ms: number): string => {
  const seconds = Math.round(ms / 1000)
  return `The endpoint did not answer within ${seconds} second${seconds === 1 ? '' : 's'}.`
}
export const tlsSentence = (reason: string): string => `The TLS handshake failed: ${reason}.`
export const redirectSentence = (status: number, location: string): string =>
  `Redirects are not followed (${status} to ${location}).`
export const answeredSentence = (status: number): string => `The endpoint answered ${status}.`

/** How much of a `Location` the redirect sentence carries. */
const LOCATION_CHARS = 200
/** How much of an underlying error message reaches the log line. */
const DETAIL_CHARS = 200

export type AttemptResult = {
  outcome: 'delivered' | 'failed'
  /** The HTTP status, or `null` when none was received. */
  code: number | null
  /** The §6.4 sentence, or `null` on success. */
  error: string | null
  /** The 4 KB excerpt, or `null` for an empty body. */
  response: string | null
  durationMs: number
  /** The error class for the log line — never the URL, the body or the response. */
  failure: string | null
  /**
   * The underlying error's message, for the row's stored record — folded into
   * the TLS sentence above, and there for a caller that wants to keep it
   * beside the §6.4 one. **Never logged** (§7.5): undici writes the address it
   * was dialling into it (`connect ECONNREFUSED 10.0.0.1:443`), which is the
   * endpoint's URL by another route.
   */
  detail: string | null
}

export type SendInput = { url: string; headers: Record<string, string>; body: string }

/**
 * Steps 4–6 of §6.3: one POST through the guarded agent, the response read
 * to the cap, and the outcome decided in order — a thrown error, a 3xx, a
 * 2xx, anything else. It knows nothing about rows or subscriptions; the
 * runner does.
 */
@Injectable()
export class WebhookDeliverer {
  constructor(
    private readonly http: WebhookHttpClient,
    private readonly config: ConfigService,
  ) {}

  async send(input: SendInput): Promise<AttemptResult> {
    const timeoutMs = this.config.get().webhooks.timeoutMs
    const started = performance.now()
    const elapsed = () => Math.round(performance.now() - started)
    const failed = (
      code: number | null,
      error: string,
      failure: string,
      response: string | null = null,
      detail: string | null = null,
    ): AttemptResult => ({
      outcome: 'failed',
      code,
      error,
      response,
      durationMs: elapsed(),
      failure,
      detail,
    })

    let res: Response
    try {
      res = await this.http.send(input.url, {
        method: 'POST',
        headers: input.headers,
        body: input.body,
        // The whole response, headers and body, within the one timeout.
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (err) {
      const described = describeFailure(err, timeoutMs)
      return failed(null, described.sentence, described.failure, null, described.detail)
    }

    let excerpt: string | null
    try {
      const bytes = await readCapped(res.body, READ_CAP_BYTES)
      excerpt = bytes.length === 0 ? null : truncateUtf8(bytes, STORED_BYTES)
    } catch (err) {
      const described = describeFailure(err, timeoutMs)
      return described.failure === 'Timeout'
        ? failed(res.status, described.sentence, described.failure, null, described.detail)
        : failed(res.status, UNREADABLE_RESPONSE, 'ReadError', null, described.detail)
    }

    if (res.status >= 300 && res.status < 400) {
      const location = (res.headers.get('location') ?? '').slice(0, LOCATION_CHARS)
      return failed(res.status, redirectSentence(res.status, location), 'Redirect', excerpt)
    }
    if (res.status >= 200 && res.status < 300) {
      return {
        outcome: 'delivered',
        code: res.status,
        error: null,
        response: excerpt,
        durationMs: elapsed(),
        failure: null,
        detail: null,
      }
    }
    return failed(res.status, answeredSentence(res.status), `Http${res.status}`, excerpt)
  }
}

/**
 * One address's failure, out of the `AggregateError` Node raises when it
 * tried several.
 *
 * Happy-Eyeballs dials every address a name resolved to and, when they all
 * fail with *different* errors, reports an `AggregateError` that carries no
 * `code` of its own — which would file a refused connection under the
 * fallback sentence and log the class as `AggregateError`. When it carries a
 * code (every address failed the same way) that code is the honest answer and
 * the aggregate is left alone.
 */
function unwrapAggregate(err: unknown): unknown {
  if (
    codeOf(err) === null &&
    typeof err === 'object' &&
    err !== null &&
    'errors' in err &&
    Array.isArray(err.errors) &&
    err.errors.length > 0
  ) {
    return err.errors[0]
  }
  return err
}

/** The error under undici's `fetch failed`, however deep it is wrapped. */
function rootCause(err: unknown): unknown {
  let current = err
  for (let depth = 0; depth < 5; depth++) {
    current = unwrapAggregate(current)
    const cause =
      typeof current === 'object' && current !== null && 'cause' in current
        ? current.cause
        : undefined
    if (cause === undefined || cause === null) return current
    current = cause
  }
  return unwrapAggregate(current)
}

function codeOf(err: unknown): string | null {
  return typeof err === 'object' && err !== null && 'code' in err && typeof err.code === 'string'
    ? err.code
    : null
}

/**
 * `name` and `message` are read off the object rather than through
 * `instanceof Error`: the timeout arrives as a `DOMException` minted in
 * another realm — Node's, not the one this module was compiled in — and an
 * `instanceof` across realms is false, which would file every timeout under
 * the fallback sentence.
 */
function nameOf(err: unknown): string {
  return typeof err === 'object' && err !== null && 'name' in err && typeof err.name === 'string'
    ? err.name
    : ''
}

function messageOf(err: unknown): string {
  const text =
    typeof err === 'object' && err !== null && 'message' in err && typeof err.message === 'string'
      ? err.message
      : String(err)
  return text.replace(/\.$/, '').slice(0, DETAIL_CHARS)
}

const TLS_CODES = new Set([
  'CERT_HAS_EXPIRED',
  'CERT_NOT_YET_VALID',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'HOSTNAME_MISMATCH',
  'ERR_TLS_CERT_ALTNAME_INVALID',
])

function isTlsFailure(code: string | null): boolean {
  return (
    code !== null &&
    (TLS_CODES.has(code) ||
      code.startsWith('ERR_TLS_') ||
      code.startsWith('ERR_SSL_') ||
      code.startsWith('ERR_OSSL_'))
  )
}

/** Which of the §6.4 sentences a thrown error earns, and the class the log names. */
function describeFailure(
  err: unknown,
  timeoutMs: number,
): { sentence: string; failure: string; detail: string } {
  const cause = rootCause(err)
  const detail = messageOf(cause)
  const name = nameOf(cause)
  const code = codeOf(cause)
  if (cause instanceof BlockedAddressError)
    return { sentence: PRIVATE_ADDRESS_AT_DELIVERY, failure: 'BlockedAddress', detail }
  if (name === 'TimeoutError' || name === 'AbortError')
    return { sentence: timeoutSentence(timeoutMs), failure: 'Timeout', detail }
  // A connect that ran out of time never became a request, so `AbortSignal`
  // never fired and neither of the names above is what arrives: undici raises
  // `UND_ERR_CONNECT_TIMEOUT` and the kernel `ETIMEDOUT`. Both are the same
  // thing to an owner — the endpoint did not answer — and the class the log
  // names stays the specific one.
  if (code === 'ETIMEDOUT' || code === 'UND_ERR_CONNECT_TIMEOUT')
    return { sentence: timeoutSentence(timeoutMs), failure: code, detail }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN' || code === 'EAI_NONAME')
    return { sentence: UNRESOLVED_HOST_AT_DELIVERY, failure: code, detail }
  if (code === 'ECONNREFUSED') return { sentence: CONNECTION_REFUSED, failure: code, detail }
  if (isTlsFailure(code)) return { sentence: tlsSentence(detail), failure: code ?? 'TLS', detail }
  return { sentence: CONNECTION_FAILED, failure: code ?? (name || 'Unknown'), detail }
}
