/** What a refused SVG is told: one sentence, because the uploader is the one who can fix it. */
export const UNSAFE_SVG =
  'This SVG contains scripts, event handlers or external references; remove them first.'

/**
 * A refusal rather than a rewrite (§7.5): a sanitiser would change the bytes,
 * and the bytes are the asset. Every expression is anchored on a literal so
 * none can backtrack; `[^>]*` runs are bounded by the next `>`.
 */
const RULES: [name: string, pattern: RegExp][] = [
  // Every element rule takes an optional namespace prefix. `xmlns:svg` binds a
  // prefix to the SVG namespace, so `<svg:script>` under a plain `<svg>` root
  // *is* the SVG script element and runs when the asset is opened; the same
  // goes for a prefix bound to XHTML, whose script element an XML document
  // executes wherever it sits. Only the root itself may not be prefixed —
  // `looksLikeSvg` does not recognise `<svg:svg>` as an SVG at all.
  ['script', /<(?:[a-z0-9_.-]+:)?script/i],
  ['event handler', /\son[a-z]+\s*=/i],
  // The same handler installed through SMIL rather than written as an
  // attribute — `<set attributeName="onload" to="…">`, a standard entry in
  // sanitiser corpora. The rule above cannot see it: the character before
  // `onload` is a quote, not whitespace.
  ['event handler', /\battributeName\s*=\s*["']?\s*on/i],
  ['javascript: url', /javascript:/i],
  ['foreignObject', /<(?:[a-z0-9_.-]+:)?foreignobject/i],
  // SVG 1.2's script element under another name.
  ['handler', /<(?:[a-z0-9_.-]+:)?handler[\s>/]/i],
  ['entity declaration', /<!entity/i],
  // An external DTD: `<!DOCTYPE svg SYSTEM "https://…">`. The rule above sees
  // an internal subset only, and a processor that resolves the identifier
  // fetches it. A `PUBLIC` identifier is deliberately left alone — every
  // Illustrator and Inkscape SVG 1.1 export carries one, and no browser
  // resolves it.
  ['external reference', /<!doctype[^>]*\ssystem\b/i],
  // An XSLT stylesheet named before the root element. Nothing an asset needs,
  // and a transform can write markup no rule below would ever see — including
  // a script element built out of `<xsl:element name="script">`.
  ['stylesheet instruction', /<\?xml-stylesheet/i],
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
    /\s(?:[a-z0-9_.-]+:)?href\s*=\s*(?:["']\s*(?!#|data:image\/)|(?!["'\s]|#|data:image\/))/i,
  ],
  // The same reference installed through SMIL, where the value lives in `to`,
  // `values`, `from` or `by` and never in an `href` attribute the rule above
  // could read: `<set attributeName="xlink:href" to="https://…"/>`. The
  // attribute being animated is the whole tell, so the value is not examined —
  // an href worth animating onto a `<use>` or an `<image>` at run time is one
  // this file has no business installing.
  ['external reference', /\battributeName\s*=\s*["']?\s*(?:[a-z0-9_.-]+:)?href/i],
  // A reference expressed in CSS rather than in an attribute. `@import` pulls
  // a stylesheet in whichever spelling it uses, and `url(…)` is how a paint
  // server, a filter or a background names what it points at — a fragment and
  // an inline image are the only two that stay inside the file. Same two
  // branches, for the same reason.
  ['external reference', /@import/i],
  ['external reference', /url\s*\(\s*(?:["']\s*(?!#|data:image\/)|(?!["'\s]|#|data:image\/))/i],
  // A backslash anywhere in CSS, which is how the two rules above are walked
  // past: `@\69 mport "https://…"` is a valid at-rule and `\75 rl(…)` a valid
  // url token, and neither spells what the literal is anchored on. Reading
  // through an escape means tokenising CSS, which is the parser §7.5 does not
  // want — so the escape itself is the refusal. Both CSS contexts, each bounded
  // by the character that ends it: `<` closes an element's content and the
  // quote closes an attribute's value. No export writes one.
  ['css escape', /<style[^>]*>[^<]*\\/i],
  ['css escape', /\sstyle\s*=\s*(?:"[^"]*\\|'[^']*\\)/i],
]

/** The name of the first rule the text trips, or `null` when it trips none. */
export function scanSvg(text: string): string | null {
  for (const [name, pattern] of RULES) if (pattern.test(text)) return name
  return null
}
