/** How many of a query's words a snippet will try to centre on. */
export const MAX_SNIPPET_TERMS = 10

/** How many characters one snippet carries, ellipses not counted. */
export const SNIPPET_WIDTH = 180

/**
 * The words of a query, as a snippet should understand them (spec §6.7).
 *
 * Mongo's own grammar is stripped first, because it is the engine's rather
 * than the reader's: a **negated** term is matched *against* and must not be
 * centred on, and a **quoted phrase**'s words are matched and must be. So the
 * query is cut on whitespace first — which is the only place a `-` can mean
 * negation and a `"` can open a phrase — and only then on anything that is not
 * a Unicode letter or digit, so a German query keeps its umlauts and a
 * Japanese one is not cut into single characters by an ASCII word boundary.
 *
 * Tokens shorter than two characters are dropped: a one-letter term occurs
 * everywhere and would centre every snippet on the first `a`.
 */
export function terms(q: string): string[] {
  const found: string[] = []
  for (const word of q.toLowerCase().split(/\s+/u)) {
    // Mongo negates a term by the hyphen that opens it, so the test has to be
    // made before the punctuation is split away — once the token has been cut
    // on non-letters there is nothing left to tell `-draft` from `draft`.
    if (word.startsWith('-')) continue
    for (const token of word.replace(/"/g, '').split(/[^\p{L}\p{N}]+/u)) {
      if (token.length < 2) continue
      found.push(token)
      if (found.length === MAX_SNIPPET_TERMS) return found
    }
  }
  return found
}

/**
 * A window of `text` around the earliest of `words`, in plain text.
 *
 * Deliberately the documentation site's own `snippetFor` with the marking
 * taken out, so the site's results look the same after the switch. The answer
 * carries **no `<mark>` and no HTML**: the site marks the terms itself, which
 * is the only way the marking can match the site's own tokenisation, and it is
 * what keeps this from being something every consumer must sanitise.
 *
 * No match starts at 0 — a hit that matched on `title` alone, or on a stem
 * whose surface form differs from the typed word, has nothing to centre on and
 * the opening of the section is the most useful thing to show. That is a known
 * limit rather than a bug: `publishing` matches an entry containing `publish`.
 */
export function snippet(text: string, words: string[]): string {
  if (text === '') return ''
  const haystack = text.toLowerCase()
  let at = -1
  for (const word of words) {
    const found = haystack.indexOf(word)
    if (found !== -1 && (at === -1 || found < at)) at = found
  }
  // A third of the window before the match, so the reader sees what leads up
  // to it as well as what follows.
  const start = openAt(text, at === -1 ? 0 : Math.max(0, at - Math.floor(SNIPPET_WIDTH / 3)))
  const end = closeAt(text, start + SNIPPET_WIDTH)
  const window = text.slice(start, end)
  return `${start > 0 ? '…' : ''}${window}${end < text.length ? '…' : ''}`
}

/**
 * `at`, moved back off the tail of a surrogate pair.
 *
 * JavaScript counts a string in UTF-16 units and an emoji is two of them, so a
 * window that opens on the second unit opens on half a character — which is
 * not a character at all, and renders as a replacement box. Back rather than
 * forward, so the emoji the reader can see is kept rather than dropped; the
 * window is one unit wider for it, which is why `end` is measured from here.
 */
function openAt(text: string, at: number): number {
  return at > 0 && isLowSurrogate(text.charCodeAt(at)) ? at - 1 : at
}

/**
 * `at`, moved back off the head of a surrogate pair.
 *
 * The mirror of `openAt`, and the reason it is a step *back* here too: the
 * pair's other half is outside the window, so there is nothing to keep, and
 * dropping the orphan is also what holds the answer to `SNIPPET_WIDTH`.
 */
function closeAt(text: string, at: number): number {
  return at < text.length && isHighSurrogate(text.charCodeAt(at - 1)) ? at - 1 : at
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff
}
