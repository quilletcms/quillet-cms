/**
 * The hosts plain `http` may go back to: the machine the client runs on.
 *
 * RFC 8252 §7.3 — a native app listening on a loopback port. Spelled out as the
 * three names a client actually writes rather than "anything resolving to
 * loopback", because what is compared here is the string a client registered,
 * and `localhost.evil.example` or `127.0.0.2` are strings that only look close.
 * `URL.hostname` keeps the brackets around an IPv6 literal.
 */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]'])

/**
 * Schemes that are never a place to deliver a code to, named so the refusal
 * can say so. None of them contains a dot, so the reverse-DNS rule below would
 * refuse them too — this is for the sentence, not the safety.
 */
const DANGEROUS_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:'])

/**
 * Whitespace and control characters (C0, DEL and C1), anywhere in the string.
 *
 * The WHATWG parser removes tabs and newlines and trims the ends before it
 * parses, so `https://claude.ai/c\tb` *parses* as `https://claude.ai/cb` while
 * the string stored — the one an authorization request is matched against,
 * exactly — is a different one. Refusing them keeps what was checked and what
 * is stored the same thing.
 */
const CONTROL_OR_SPACE = /[\p{Cc}\s]/u

/**
 * Why `uri` cannot be registered as a redirect URI, or `null` when it can
 * (design §5.2).
 *
 * The redirect URI is where an authorization code is delivered, which makes it
 * the one value in the flow an attacker most wants to choose. Allowed is what
 * every known MCP client needs and no more: `https` with a host (claude.ai and
 * ChatGPT call back to their own domains), plain `http` only to loopback on any
 * port (Claude Code and LM Studio listen locally), and a private-use scheme
 * written as reverse DNS with at least one dot (`com.example.app:/callback`,
 * RFC 8252 §7.1). Never a fragment: RFC 6749 §3.1.2 forbids one, and a code
 * appended after a `#` would never reach a server at all.
 *
 * A sentence rather than a code, because it is shown to whoever is setting up
 * the client — under `redirect_uris` in the 422 — and has to say what to change.
 */
export function redirectUriProblem(uri: string): string | null {
  if (CONTROL_OR_SPACE.test(uri))
    return 'A redirect URI cannot contain spaces or control characters.'
  if (uri.includes('#')) return 'A redirect URI cannot carry a fragment.'

  let url: URL
  try {
    url = new URL(uri)
  } catch {
    return 'A redirect URI has to be an absolute URL.'
  }

  if (url.protocol === 'https:') {
    return url.hostname ? null : 'An https redirect URI needs a host.'
  }
  if (url.protocol === 'http:') {
    return LOOPBACK_HOSTS.has(url.hostname)
      ? null
      : 'Plain http is allowed only back to localhost, 127.0.0.1 or [::1]. Use https.'
  }
  if (DANGEROUS_SCHEMES.has(url.protocol)) {
    return `The ${url.protocol} scheme cannot be a redirect URI.`
  }
  if (!url.protocol.slice(0, -1).includes('.')) {
    return 'An app’s own scheme has to be written as reverse DNS, such as com.example.app:/callback.'
  }
  return null
}
