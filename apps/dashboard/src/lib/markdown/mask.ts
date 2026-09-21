/**
 * Code, blanked out so a pattern can be looked for everywhere but inside it.
 *
 * The representability checks that read the source rather than the token tree —
 * an HTML comment, a footnote, math, a definition list — would otherwise refuse
 * a document for something a reader never sees as markup: a shell fence full of
 * `$ cmd` is not math, and `[^1]` inside a code span is not a footnote. Blanking
 * keeps the length of what it replaces, so an index into the mask is an index
 * into the source and a line-anchored pattern still sees the same lines.
 */

/** A line that is only whitespace — the end of a paragraph, and of an indented block. */
const BLANK = /^[ \t]*$/
/** Four spaces or a tab at the start of a line, which is CommonMark's indented code. */
const INDENTED = /^(?: {4}|\t)/

/** Fenced blocks, indented blocks and code spans, replaced by spaces. */
export function maskCode(source: string): string {
  const out: string[] = []
  let fence: string | null = null
  /**
   * Whether an indented line here opens or continues a code block.
   *
   * CommonMark's rule, and the whole of it: four spaces make a code block only
   * where a paragraph is not already running, because inside one they are a
   * continuation line. So the flag is set by a blank line and by an indented
   * line, and cleared by any other line of text — which means `    x[^1]y`
   * under a blank line is code and is masked, while the same line under
   * `Some prose.` is the second line of that paragraph and is scanned.
   *
   * It starts true: the first line of a document has no paragraph above it.
   */
  let indentable = true
  for (const line of source.split('\n')) {
    // A fence inside a quote is still a fence: the `>` markers and the
    // indentation come off before the line is read as one, or a `$` in a quoted
    // code block would be refused as arithmetic nobody wrote.
    const body = line.replace(/^(?:\s*>)*\s{0,3}/, '')
    if (fence === null) {
      const opened = /^(`{3,}|~{3,})/.exec(body)
      if (opened === null) {
        // An indented code block: masked where one can start, and its blank
        // lines keep it open, exactly as a reader reads it. A quoted or listed
        // line is left alone — indentation there is the marker's, not code's,
        // and `body` having had it stripped is what tells the two apart.
        if (BLANK.test(line)) {
          out.push(line)
          indentable = true
          continue
        }
        if (indentable && INDENTED.test(line) && line === body.padStart(line.length)) {
          out.push(' '.repeat(line.length))
          continue
        }
        out.push(line)
        indentable = false
        continue
      }
      fence = opened[1]
    } else if (body.startsWith(fence) && /^(`+|~+)\s*$/.test(body)) {
      fence = null
    }
    indentable = false
    // A fence that is never closed masks the rest of the document, which is
    // what a reader does with it too.
    out.push(' '.repeat(line.length))
  }
  return maskCodeSpans(out.join('\n'))
}

/**
 * Backtick spans, replaced by spaces.
 *
 * A run opens a span only if the same run closes it, and a backslash-escaped
 * backtick opens nothing — the two rules that keep a lone `` ` `` in prose from
 * swallowing the rest of the paragraph.
 */
function maskCodeSpans(text: string): string {
  let out = ''
  let i = 0
  while (i < text.length) {
    if (text[i] === '\\' && i + 1 < text.length) {
      out += text.slice(i, i + 2)
      i += 2
      continue
    }
    if (text[i] !== '`') {
      out += text[i]
      i += 1
      continue
    }
    const run = /^`+/.exec(text.slice(i))![0]
    const close = nextRun(text, i + run.length, run.length)
    if (close === -1) {
      out += run
      i += run.length
      continue
    }
    out += ' '.repeat(close + run.length - i)
    i = close + run.length
  }
  return out
}

/** Where the next backtick run of exactly this length starts, or `-1`. */
function nextRun(text: string, from: number, length: number): number {
  const runs = /`+/g
  runs.lastIndex = from
  let match: RegExpExecArray | null
  while ((match = runs.exec(text)) !== null) if (match[0].length === length) return match.index
  return -1
}
