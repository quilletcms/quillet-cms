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

/** Fenced blocks and code spans, replaced by spaces. */
export function maskCode(source: string): string {
  const out: string[] = []
  let fence: string | null = null
  for (const line of source.split('\n')) {
    // A fence inside a quote is still a fence: the `>` markers and the
    // indentation come off before the line is read as one, or a `$` in a quoted
    // code block would be refused as arithmetic nobody wrote.
    const body = line.replace(/^(?:\s*>)*\s{0,3}/, '')
    if (fence === null) {
      const opened = /^(`{3,}|~{3,})/.exec(body)
      if (opened === null) {
        out.push(line)
        continue
      }
      fence = opened[1]
    } else if (body.startsWith(fence) && /^(`+|~+)\s*$/.test(body)) {
      fence = null
    }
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
export function maskCodeSpans(text: string): string {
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
