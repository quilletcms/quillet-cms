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
  nbsp: ' ',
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

/**
 * `&#92;`, `&#x5c;`, `&bsol;`. The semicolon is required: this is XML, not HTML.
 *
 * The digit runs are unbounded on purpose. XML puts no limit on leading zeros
 * and a browser decodes `&#000000064;` to `@` like any other spelling, so a
 * decoder that counts digits is a decoder that padding walks past. What a run
 * of digits *means* is the only thing that can reject it, and `codePointOf`
 * does that.
 */
const CHARACTER_REFERENCE = /&(?:#(\d+);|#x([0-9a-f]+);|([a-z]{2,8});)/gi

/** `\69`, `\0069 `, `\ `, and the escaped newline that continues a line. */
const CSS_ESCAPE = /\\(?:([0-9a-f]{1,6})(?:\r\n|[ \t\r\n\f])?|(\r\n|[\n\r\f])|([\s\S]))/gi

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

/**
 * The character a run of digits denotes. Leading zeros carry no meaning, so
 * they are dropped before the value is read rather than counted: what is left
 * is either a code point or it is out of range, and out of range is `null`.
 */
function codePointOf(digits: string, radix: number): string | null {
  const significant = digits.replace(/^0+/, '')
  // Longer than any code point can be spelled, so out of range by its length
  // alone — and a guard against handing megabytes of digits to `parseInt`.
  if (significant.length === 0 || significant.length > 8) return null
  return fromCode(Number.parseInt(significant, radix))
}

function decodeReferences(value: string): string {
  if (!value.includes('&')) return value
  return value.replace(CHARACTER_REFERENCE, (match, decimal, hex, name) => {
    if (decimal !== undefined) return codePointOf(decimal as string, 10) ?? match
    if (hex !== undefined) return codePointOf(hex as string, 16) ?? match
    return NAMED_REFERENCES[(name as string).toLowerCase()] ?? match
  })
}

function decodeCssEscapes(value: string): string {
  if (!value.includes('\\')) return value
  return value.replace(CSS_ESCAPE, (_match, hex, newline, literal) => {
    if (hex !== undefined) return fromCode(Number.parseInt(hex as string, 16)) ?? '�'
    if (newline !== undefined) return ''
    return literal as string
  })
}

/** A prefixed name is in nobody's namespace but its own; the local name decides. */
function localName(name: string): string {
  return name.slice(name.lastIndexOf(':') + 1).toLowerCase()
}

function isCssValued(name: string): boolean {
  return CSS_VALUED_ATTRIBUTES.has(localName(name))
}

const enum Char {
  tab = 0x09,
  newline = 0x0a,
  formFeed = 0x0c,
  carriageReturn = 0x0d,
  space = 0x20,
  quote = 0x22,
  apostrophe = 0x27,
  hyphen = 0x2d,
  period = 0x2e,
  slash = 0x2f,
  zero = 0x30,
  nine = 0x39,
  colon = 0x3a,
  less = 0x3c,
  equals = 0x3d,
  greater = 0x3e,
  upperA = 0x41,
  upperZ = 0x5a,
  openBracket = 0x5b,
  closeBracket = 0x5d,
  underscore = 0x5f,
  lowerA = 0x61,
  lowerZ = 0x7a,
  ascii = 0x7f,
}

function isSpace(code: number): boolean {
  return (
    code === Char.space ||
    code === Char.tab ||
    code === Char.newline ||
    code === Char.carriageReturn ||
    code === Char.formFeed
  )
}

/** Everything above ASCII is a name character in XML; enumerating the ranges buys nothing here. */
function isNameStart(code: number): boolean {
  return (
    (code >= Char.lowerA && code <= Char.lowerZ) ||
    (code >= Char.upperA && code <= Char.upperZ) ||
    code === Char.underscore ||
    code === Char.colon ||
    code > Char.ascii
  )
}

function isNameChar(code: number): boolean {
  return (
    isNameStart(code) ||
    (code >= Char.zero && code <= Char.nine) ||
    code === Char.hyphen ||
    code === Char.period
  )
}

/** A span of the document a browser interprets, and whether CSS is what interprets it. */
type Region = { start: number; end: number; css: boolean }

/**
 * The index just past `terminator`, or `-1` when the document never writes it.
 *
 * A missing terminator is never read as "the rest of the file is inside this
 * construct". That reading is what lets five characters — `<!--`, `<?`,
 * `<![CDATA[` — hide every style element after them, and an unterminated
 * construct is malformed in the first place: no exporter writes one. The caller
 * resumes just past the opening delimiter instead, so the file is read on
 * rather than skipped, and the strictness lands only on files that are already
 * broken.
 */
function endOf(text: string, terminator: string, from: number): number {
  const end = text.indexOf(terminator, from)
  return end < 0 ? -1 : end + terminator.length
}

/**
 * Past a `<!…>` declaration — a doctype, with or without an internal subset —
 * or `-1` when it is never closed. The subset is bracketed and may hold `>`
 * inside declarations and inside quoted literals, so neither ends the
 * declaration while it is open.
 */
function endOfDeclaration(text: string, from: number): number {
  let index = from
  let depth = 0
  while (index < text.length) {
    const code = text.charCodeAt(index)
    if (code === Char.quote || code === Char.apostrophe) {
      const quoted = endOf(text, text[index], index + 1)
      if (quoted < 0) return -1
      index = quoted
      continue
    }
    if (code === Char.openBracket) depth += 1
    else if (code === Char.closeBracket) depth -= 1
    else if (code === Char.greater && depth <= 0) return index + 1
    index += 1
  }
  return -1
}

/**
 * Where a style element's body ends: the first `</style>` that is not inside a
 * CDATA section, in any namespace prefix. An unterminated body runs to the end
 * of the file, which is the widest reading and so the strict one.
 */
function findStyleEnd(text: string, from: number): number {
  let index = from
  while (index < text.length) {
    const less = text.indexOf('<', index)
    if (less < 0) return text.length
    if (text.startsWith('<![CDATA[', less)) {
      const cdata = endOf(text, ']]>', less + 9)
      index = cdata < 0 ? text.length : cdata
      continue
    }
    if (text.startsWith('</', less)) {
      let after = less + 2
      while (after < text.length && isNameChar(text.charCodeAt(after))) after += 1
      if (localName(text.slice(less + 2, after)) === 'style') return less
    }
    index = less + 1
  }
  return text.length
}

/**
 * Every region of the document a browser interprets, found in one left-to-right
 * pass that never looks backwards.
 *
 * This replaces the expression that used to find the same regions. An
 * expression has to guess where it is from the characters under it, and three
 * rounds of this scanner were spent on the ways that guess can be made wrong: a
 * lone `"` in drawn text made the next attribute value start in the wrong
 * place and switched decoding off for the rest of the file; a prefixed
 * `<svg:style>` was not the literal `<style` the pattern wanted, so its body
 * was never a stylesheet; and a body long enough overflowed the engine's
 * backtracking stack and threw. A scan that carries its own state has none of
 * those failures available to it, because it is never guessing — it knows
 * whether it is in a tag, in an attribute value and under which quote, in a
 * style element's body, in a comment, in a CDATA section, in a processing
 * instruction or in a doctype's internal subset, because it walked in.
 *
 * Text content is deliberately not a region. `&lt;script&gt;` between `<text>`
 * tags is a picture of a script, not a script, and decoding it would refuse any
 * SVG that draws a code snippet.
 *
 * Every index moves forwards only, so the cost is the length of the file.
 */
function interpretedRegions(text: string): Region[] {
  const regions: Region[] = []
  const length = text.length
  let index = 0

  while (index < length) {
    const less = text.indexOf('<', index)
    if (less < 0) break
    index = less

    // The four things that open with `<` and are not a tag. A browser reads
    // none of them as markup, and none of them is interpreted, so the scan
    // steps over each to its own terminator and nothing inside can be mistaken
    // for the start of an attribute value. One that is never terminated ends
    // at its opening delimiter instead — see `endOf`.
    if (text.startsWith('<!--', index)) {
      index = Math.max(endOf(text, '-->', index + 4), index + 4)
      continue
    }
    if (text.startsWith('<![CDATA[', index)) {
      index = Math.max(endOf(text, ']]>', index + 9), index + 9)
      continue
    }
    if (text.startsWith('<?', index)) {
      index = Math.max(endOf(text, '?>', index + 2), index + 2)
      continue
    }
    if (text.startsWith('<!', index)) {
      index = Math.max(endOfDeclaration(text, index + 2), index + 2)
      continue
    }

    let cursor = index + 1
    const closing = text.charCodeAt(cursor) === Char.slash
    if (closing) cursor += 1
    if (cursor >= length || !isNameStart(text.charCodeAt(cursor))) {
      // A `<` that opens nothing — drawn text in a file no XML parser would
      // accept. It is one character of content; the scan does not rewind.
      index = less + 1
      continue
    }
    const nameStart = cursor
    while (cursor < length && isNameChar(text.charCodeAt(cursor))) cursor += 1
    const name = text.slice(nameStart, cursor)

    // Inside the tag, where an attribute value is the only interpreted thing.
    let lastSlash = -1
    let selfClosing = false
    while (cursor < length) {
      const code = text.charCodeAt(cursor)
      if (code === Char.greater) {
        selfClosing = lastSlash === cursor - 1
        cursor += 1
        break
      }
      if (code === Char.slash) {
        lastSlash = cursor
        cursor += 1
        continue
      }
      if (!isNameStart(code)) {
        // Whitespace between attributes, or a character that belongs to no
        // attribute at all. Either way it is one character.
        cursor += 1
        continue
      }
      const attributeStart = cursor
      cursor += 1
      while (cursor < length && isNameChar(text.charCodeAt(cursor))) cursor += 1
      const attribute = text.slice(attributeStart, cursor)

      let after = cursor
      while (after < length && isSpace(text.charCodeAt(after))) after += 1
      if (text.charCodeAt(after) !== Char.equals) continue // a valueless attribute
      after += 1
      while (after < length && isSpace(text.charCodeAt(after))) after += 1

      const quote = text.charCodeAt(after)
      let valueStart: number
      let valueEnd: number
      if (quote === Char.quote || quote === Char.apostrophe) {
        valueStart = after + 1
        const close = text.indexOf(text[after], valueStart)
        valueEnd = close < 0 ? length : close
        cursor = close < 0 ? length : close + 1
      } else {
        valueStart = after
        let end = after
        while (
          end < length &&
          !isSpace(text.charCodeAt(end)) &&
          text.charCodeAt(end) !== Char.greater
        )
          end += 1
        valueEnd = end
        cursor = end
      }
      if (valueEnd > valueStart)
        regions.push({ start: valueStart, end: valueEnd, css: isCssValued(attribute) })
    }

    // A style element's body is a stylesheet, under whatever prefix the file
    // binds to the SVG namespace — every rule above already takes the prefix,
    // and the region it applies to has to take it too.
    if (!closing && !selfClosing && localName(name) === 'style') {
      const bodyEnd = findStyleEnd(text, cursor)
      if (bodyEnd > cursor) regions.push({ start: cursor, end: bodyEnd, css: true })
      index = bodyEnd
      continue
    }
    index = cursor
  }

  return regions
}

/**
 * The document as the browser will read it, and whether the decoding finished.
 *
 * The regions are found once, in the text as written, and every round of
 * decoding then rewrites those same spans. That order is the point rather than
 * an implementation detail: a `&quot;` decoded inside an attribute value used
 * to be able to move where the *next* value was thought to begin, which let a
 * crafted attribute switch the pass off for everything after it. A span decided
 * before any decoding happens cannot be moved by what the decoding produces.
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
  const regions = interpretedRegions(text)
  if (regions.length === 0) return { text, settled: true }

  const values = regions.map((region) => text.slice(region.start, region.end))
  let touched = false
  let settled = false
  for (let round = 0; round <= MAX_REFERENCE_ROUNDS; round += 1) {
    let changed = false
    for (let at = 0; at < values.length; at += 1) {
      const next = decodeReferences(values[at])
      if (next !== values[at]) {
        values[at] = next
        changed = true
      }
    }
    if (!changed) {
      settled = true
      break
    }
    touched = true
  }
  for (let at = 0; at < values.length; at += 1) {
    if (!regions[at].css) continue
    const next = decodeCssEscapes(values[at])
    if (next === values[at]) continue
    values[at] = next
    touched = true
  }
  if (!touched) return { text, settled }

  let rewritten = ''
  let cursor = 0
  for (let at = 0; at < regions.length; at += 1) {
    rewritten += text.slice(cursor, regions[at].start) + values[at]
    cursor = regions[at].end
  }
  return { text: rewritten + text.slice(cursor), settled }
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
