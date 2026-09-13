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
]

/**
 * The rules above are spelling-blind: `@import` written `@&#92;69 mport` is the
 * same at-rule to a browser and nothing at all to a literal. Rather than teach
 * each rule every spelling — which is how the last round ended up refusing any
 * backslash in CSS, a thing real icon-font exports write — the text is first
 * decoded into the characters it denotes and the same rules are run again over
 * the result. Every bypass in this family is one literal in fancy dress, so one
 * decoder closes all of them.
 *
 * Decoding is for matching only. Nothing below touches the stored bytes: the
 * asset is served exactly as it was uploaded.
 */

/** The XML five, plus the HTML names for the punctuation a rule is built out of. */
const NAMED_REFERENCES: Record<string, string> = {
  amp: '&',
  apos: "'",
  ast: '*',
  bsol: '\\',
  colon: ':',
  comma: ',',
  commat: '@',
  dollar: '$',
  equals: '=',
  excl: '!',
  gt: '>',
  lcub: '{',
  lowbar: '_',
  lpar: '(',
  lsqb: '[',
  lt: '<',
  nbsp: ' ',
  newline: '\n',
  num: '#',
  percnt: '%',
  period: '.',
  plus: '+',
  quest: '?',
  quot: '"',
  rcub: '}',
  rpar: ')',
  rsqb: ']',
  semi: ';',
  sol: '/',
  tab: '\t',
  verbar: '|',
}

/** `&#92;`, `&#x5c;`, `&bsol;`. The semicolon is required: this is XML, not HTML. */
const CHARACTER_REFERENCE = /&(?:#(\d{1,8});|#x([0-9a-f]{1,6});|([a-z]{2,8});)/gi

/** `\69`, `\0069 `, `\ `, and the escaped newline that continues a line. */
const CSS_ESCAPE = /\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\n\r\f])|([\s\S]))/gi

/**
 * The two places a decoded character is *interpreted* rather than drawn: the
 * body of a `<style>` element, and an attribute's value. Text content is left
 * alone deliberately — `&lt;script&gt;` between `<text>` tags is a picture of a
 * script, not a script, and decoding it would refuse a drawing of a code
 * snippet. The `<style>` open tag stops at the first `<` or `>` so a run of
 * unterminated `<style` cannot be rescanned to the end of the file once per
 * occurrence, and the body takes any `<` that does not start `</style` so a
 * CDATA section is covered too.
 */
const REGION =
  /(<style\b[^<>]*>)((?:[^<]|<(?!\/style))*)|(\s([a-z_:][\w:.-]*)\s*=\s*")([^"]*)|(\s([a-z_:][\w:.-]*)\s*=\s*')([^']*)/gi

/**
 * Attributes whose value a browser hands to the CSS tokeniser, where a `\`
 * escape therefore means something. `style` and the presentation attributes
 * that can name a resource — the ones the previous rule never looked at, so
 * `fill="\75 rl(https://…)"` went straight through.
 */
const CSS_VALUED_ATTRIBUTES = new Set([
  'background',
  'background-image',
  'clip-path',
  'color',
  'content',
  'cursor',
  'fill',
  'filter',
  'flood-color',
  'font-family',
  'lighting-color',
  'marker',
  'marker-end',
  'marker-mid',
  'marker-start',
  'mask',
  'src',
  'stop-color',
  'stroke',
  'style',
])

/** How many rounds of reference decoding are spent before the text is judged hostile. */
const MAX_REFERENCE_ROUNDS = 3

/** A code point as a character, or `null` when it names nothing. */
function fromCode(code: number): string | null {
  if (code <= 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return null
  return String.fromCodePoint(code)
}

function decodeReferences(value: string): string {
  if (!value.includes('&')) return value
  return value.replace(CHARACTER_REFERENCE, (match, decimal, hex, name) => {
    if (decimal !== undefined) return fromCode(Number.parseInt(decimal, 10)) ?? match
    if (hex !== undefined) return fromCode(Number.parseInt(hex, 16)) ?? match
    return NAMED_REFERENCES[(name as string).toLowerCase()] ?? match
  })
}

function decodeCssEscapes(value: string): string {
  if (!value.includes('\\')) return value
  return value.replace(CSS_ESCAPE, (_match, hex, newline, literal) => {
    if (hex !== undefined) return fromCode(Number.parseInt(hex, 16)) ?? '�'
    if (newline !== undefined) return ''
    return literal as string
  })
}

/** A prefixed presentation attribute is in nobody's namespace but its own; the local name decides. */
function isCssValued(name: string): boolean {
  const local = name.slice(name.lastIndexOf(':') + 1).toLowerCase()
  return CSS_VALUED_ATTRIBUTES.has(local)
}

/** Rewrite every interpreted region of the document through `decode`, leaving the markup around it alone. */
function mapRegions(text: string, decode: (value: string, css: boolean) => string): string {
  return text.replace(
    REGION,
    (
      _match: string,
      styleOpen: string | undefined,
      styleBody: string | undefined,
      leadDouble: string | undefined,
      nameDouble: string | undefined,
      valueDouble: string | undefined,
      leadSingle: string | undefined,
      nameSingle: string | undefined,
      valueSingle: string | undefined,
    ) => {
      if (styleOpen !== undefined) return styleOpen + decode(styleBody ?? '', true)
      const lead = leadDouble ?? leadSingle ?? ''
      const name = nameDouble ?? nameSingle ?? ''
      return lead + decode(valueDouble ?? valueSingle ?? '', isCssValued(name))
    },
  )
}

/**
 * The document as the browser will read it, and whether the decoding finished.
 *
 * References are decoded to a fixed point rather than once, because a single
 * pass is walked past by `&amp;#92;`. The fixed point is budgeted: each round
 * is strictly shorter than the last, so an unbudgeted loop would be quadratic
 * on a file built out of nothing but nested references. Text still decoding
 * when the budget runs out is not decoded further — it is refused, which is the
 * safe end of that trade and costs no legitimate file anything, since XML
 * decodes references exactly once and no exporter writes a second layer.
 *
 * CSS escapes are then decoded once and only once, which is what a browser
 * does: `\\69 mport` is a literal backslash followed by text, not `@import`,
 * and a second pass would invent a reference that is not there.
 */
function normalise(text: string): { text: string; settled: boolean } {
  let decoded = text
  let settled = false
  for (let round = 0; round <= MAX_REFERENCE_ROUNDS; round += 1) {
    const next = mapRegions(decoded, (value) => decodeReferences(value))
    if (next === decoded) {
      settled = true
      break
    }
    decoded = next
  }
  return {
    text: mapRegions(decoded, (value, css) => (css ? decodeCssEscapes(value) : value)),
    settled,
  }
}

function firstRule(text: string): string | null {
  for (const [name, pattern] of RULES) if (pattern.test(text)) return name
  return null
}

/** The name of the first rule the text trips, or `null` when it trips none. */
export function scanSvg(text: string): string | null {
  const written = firstRule(text)
  if (written !== null) return written
  const { text: decoded, settled } = normalise(text)
  if (decoded !== text) {
    const spelled = firstRule(decoded)
    if (spelled !== null) return spelled
  }
  return settled ? null : 'nested encoding'
}
