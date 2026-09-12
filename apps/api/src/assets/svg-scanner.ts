/** What a refused SVG is told: one sentence, because the uploader is the one who can fix it. */
export const UNSAFE_SVG =
  'This SVG contains scripts, event handlers or external references; remove them first.'

/**
 * A refusal rather than a rewrite (§7.5): a sanitiser would change the bytes,
 * and the bytes are the asset. Every expression is anchored on a literal so
 * none can backtrack; `[^>]*` runs are bounded by the next `>`.
 */
const RULES: [name: string, pattern: RegExp][] = [
  ['script', /<script/i],
  ['event handler', /\son[a-z]+\s*=/i],
  // The same handler installed through SMIL rather than written as an
  // attribute — `<set attributeName="onload" to="…">`, a standard entry in
  // sanitiser corpora. The rule above cannot see it: the character before
  // `onload` is a quote, not whitespace.
  ['event handler', /\battributeName\s*=\s*["']?\s*on/i],
  ['javascript: url', /javascript:/i],
  ['foreignObject', /<foreignobject/i],
  // SVG 1.2's script element under another name.
  ['handler', /<handler[\s>/]/i],
  ['entity declaration', /<!entity/i],
  // Any `href`/`xlink:href` — on `<use>`, `<image>`, `<a>` or anything else —
  // whose value is not a fragment or an inline image. Two branches rather than
  // an optional quote: `["']?` can match nothing, so backtracking would step
  // over the opening quote and read `"` itself as the value — which made every
  // `href="#a"` an external reference. Quoted and unquoted are separate, and
  // neither can give the quote back. Whitespace is out of the unquoted branch
  // for that same reason one step along: `href = "#a"` let the engine give the
  // `\s*` back and read the space itself as the value.
  [
    'external reference',
    /\s(?:xlink:)?href\s*=\s*(?:["']\s*(?!#|data:image\/)|(?!["'\s]|#|data:image\/))/i,
  ],
  // A reference expressed in CSS rather than in an attribute. `@import` pulls
  // a stylesheet in whichever spelling it uses, and `url(…)` is how a paint
  // server, a filter or a background names what it points at — a fragment and
  // an inline image are the only two that stay inside the file. Same two
  // branches, for the same reason.
  ['external reference', /@import/i],
  ['external reference', /url\s*\(\s*(?:["']\s*(?!#|data:image\/)|(?!["'\s]|#|data:image\/))/i],
]

/** The name of the first rule the text trips, or `null` when it trips none. */
export function scanSvg(text: string): string | null {
  for (const [name, pattern] of RULES) if (pattern.test(text)) return name
  return null
}
