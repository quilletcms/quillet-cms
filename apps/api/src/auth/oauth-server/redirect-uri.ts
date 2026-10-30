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
 * Schemes that are never a place to deliver a code to.
 *
 * A private-use scheme is accepted otherwise, so this list *is* the safety
 * now, not only the sentence: the ones a browser runs or renders itself
 * (`javascript:`, `data:`, `vbscript:`, `blob:`, `about:`) and the web's other
 * special schemes (`ws:`, `wss:`, `ftp:`, `file:`), none of which is an app
 * listening for a code. `http:` and `https:` have their own rules above it.
 */
const DANGEROUS_SCHEMES = new Set([
  'javascript:',
  'data:',
  'file:',
  'vbscript:',
  'blob:',
  'about:',
  'ws:',
  'wss:',
  'ftp:',
])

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
 * port (Claude Code and LM Studio listen locally), and an app's private-use
 * scheme (RFC 8252 §7.1) — `com.example.app:/callback`, and `cursor://…` too.
 * The RFC recommends reverse DNS for these, but Cursor registers a scheme with
 * no dot, so any scheme the parser accepts will do that is not one of the web's
 * own or on the list above. Never a fragment: RFC 6749 §3.1.2 forbids one, and
 * a code appended after a `#` would never reach a server at all.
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

  return schemeProblem(url) ?? canonicalProblem(uri, url)
}

/** Whether `url`'s scheme and host are a place a code may go, as above. */
function schemeProblem(url: URL): string | null {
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
  return null
}

/**
 * Whether `uri` is written the way the URL parser writes it back.
 *
 * Every check above reads the *parsed* URL, and the parser is generous:
 * `https://evil.com\@claude.ai/cb` is evil.com with a path, `http://2130706433/`
 * and `http://①②⑦.0.0.1/` are 127.0.0.1, `https:claude.ai` is
 * `https://claude.ai/`. Stored as written, such a string reads as one address
 * to the person looking at it and goes to another — and the string is what an
 * authorization request is matched against, and what the approval page derives
 * the host it shows from. Requiring the parser's own spelling makes the
 * written, the checked and the visited address one thing.
 *
 * The single allowance is the root path's slash, which the parser adds to a
 * bare origin: `https://claude.ai` is the same address as `https://claude.ai/`
 * by any reading, and clients do register it that way.
 */
function canonicalProblem(uri: string, url: URL): string | null {
  if (url.href === uri || url.href === `${uri}/`) return null
  return `Write the redirect URI as the browser would read it: ${url.href.slice(0, 200)}`
}

/**
 * The host a redirect URI sends a browser to, as the approval page names it
 * ("**Claude** will be sent back to `claude.ai`", design §5.3) and as a client
 * that registered no name is called.
 *
 * The client's name is attacker-chosen; where its codes go is the one thing
 * about it that registration checked, so this is what a person anchors on to
 * tell Claude from something calling itself Claude. Scheme-aware for that
 * reason: for `http` and `https` it is the parsed host, the address the
 * browser really goes to. For an app's own scheme there is no host at all —
 * the operating system hands the URI to whichever app claimed the scheme — so
 * it is the scheme, and never a host-looking part after it:
 * `com.evil.app://claude.ai/cb` is `com.evil.app`, not `claude.ai`.
 *
 * Takes a URI `redirectUriProblem` has accepted, so it parses.
 */
export function redirectHostOf(uri: string): string {
  const url = new URL(uri)
  if (url.protocol === 'https:' || url.protocol === 'http:') return url.hostname
  return url.protocol.slice(0, -1)
}
