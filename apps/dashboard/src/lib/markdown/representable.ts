import type Token from 'markdown-it/lib/token.mjs'
import { maskCode } from './mask'
import { markdownIt } from './parse'
import { roundTrip } from './round-trip'
import { UNREPRESENTABLE_ATTR } from './task-lists'

/**
 * What a construct is called in the notice, in the words §3.1 uses.
 *
 * Keyed by the `markdown-it` token the parse produced, so the sentence names
 * what is actually in the document rather than a guess from a regular
 * expression over the source.
 */
export const UNREPRESENTABLE_NAMES: Record<string, string> = {
  html_block: 'raw HTML',
  html_inline: 'raw HTML',
  footnote_ref: 'a footnote',
  footnote_block: 'a footnote',
  footnote_open: 'a footnote',
  math_inline: 'math',
  math_block: 'math',
  dl_open: 'a definition list',
  dd_open: 'a definition list',
  dt_open: 'a definition list',
}

/**
 * The shapes that survive `html: false` and a plugin-less parse as plain text.
 *
 * A construct another renderer treats as markup is a construct this editor must
 * not silently claim: it would be escaped into literal characters on the way
 * out — the body quietly *changed* rather than loudly refused, which is the one
 * outcome this whole check exists to prevent. Footnotes, math and definition
 * lists need no plugin to be *recognised* here, only to be parsed.
 *
 * Every one of them reads the source with code masked out (`mask.ts`), because
 * a shell fence full of `$ cmd` is not math and a `[^1]` inside a code span is
 * not a footnote. `TAG` is the exception that needs no masking: it reads a
 * `text` token, and code arrives as `code_inline` and `fence` tokens of its own.
 */
const TAG = /<[A-Za-z/]/
const COMMENT = /<!--/
const FOOTNOTE = /\[\^[^\]\s]+\]/
/** A line that opens a definition, directly under the term it defines. */
const DEFINITION = /^(?!\s*$).*\n:[ \t]/m
/**
 * Pandoc's rule, so a price is a price.
 *
 * `$` opens only when a non-space follows it and closes only when a non-space
 * precedes it and no digit follows — which is exactly what makes `costs $5 and
 * $10` arithmetic and `$x = 1$` an equation. `$$…$$` is the display form and
 * may run over lines.
 */
const MATH_DISPLAY = /(?<!\\)\$\$[^]*?(?<!\\)\$\$/
const MATH_INLINE = /(?<!\\)\$(?=\S)(?:[^$\n]|\\\$)*?(?<=\S)(?<!\\)\$(?!\d)/

export type Representability =
  { representable: true; canonical: boolean } | { representable: false; what: string }

/** The notice §3.1 words, with the offending construct named in it. */
export const unrepresentableNotice = (what: string): string =>
  `This document uses Markdown the visual editor can't represent (${what}), so it opens in Source to keep it intact.`

/**
 * Whether this body can be edited visually, and whether doing so would leave
 * it byte-identical.
 *
 * Two answers rather than one because §2 and §3.1 ask two different questions.
 * §2 asks whether the document *renders* the same after a round trip, which is
 * what decides whether Visual is offered at all; §3.1 asks whether the round
 * trip is byte-identical, which is what decides whether the writer is warned
 * that their `*` bullets will become `-` the first time they type. A document
 * that is representable but not canonical still opens in Visual and still
 * changes nothing until it is edited — the no-op guarantee is about `onChange`,
 * not about the parse.
 *
 * The comment check runs before the token scan because a comment is raw HTML
 * too, and `an HTML comment` is the more useful half of that truth to put in
 * front of a writer.
 */
export function representabilityOf(markdown: string): Representability {
  const masked = maskCode(markdown)
  if (COMMENT.test(masked)) return { representable: false, what: 'an HTML comment' }

  const offender = firstUnrepresentable(markdownIt().parse(markdown, {}))
  if (offender !== null) return { representable: false, what: offender }

  if (FOOTNOTE.test(masked)) return { representable: false, what: 'a footnote' }
  if (MATH_DISPLAY.test(masked) || MATH_INLINE.test(masked)) {
    return { representable: false, what: 'math' }
  }
  if (DEFINITION.test(masked)) return { representable: false, what: 'a definition list' }
  const tilde = tildeRefusal(masked)
  if (tilde !== null) return { representable: false, what: tilde }

  try {
    return { representable: true, canonical: roundTrip(markdown) === markdown }
  } catch {
    // A token with no spec, which is the same answer in different words: the
    // parser could not hold it, so the editor must not be offered.
    return { representable: false, what: 'Markdown this editor does not know' }
  }
}

/**
 * The tilde shapes GFM reads differently from the parser that writes them back.
 *
 * markdown-it strikes `~~two~~` and nothing else, so `~one~` arrives as text
 * and is written back escaped — a struck-through phrase turned into literal
 * tildes on the page — and a run of three or more, which GFM leaves as text
 * altogether, is halved into a strike the writer never typed. Teaching the
 * parser either form was tried and withdrawn: pairing is a decision about a
 * whole stretch of text, and every cheap approximation of one turned a home
 * directory or an approximate price into markup. So the editor declines the
 * document instead, and nothing else about a tilde changes.
 *
 * Both answers read the code-masked source (`mask.ts`), which is also why a
 * `~~~` fence is not a run: it is spaces by the time this sees it.
 */
const PUNCTUATION = /[!-/:-@[-`{-~]/
const TILDE_RUN = /~{3,}/

function tildeRefusal(masked: string): string | null {
  if (TILDE_RUN.test(masked)) return 'a run of three or more tildes'
  return scans(masked).some(pairs) ? 'single-tilde strikethrough' : null
}

/**
 * The stretches of text a pair may form inside.
 *
 * GFM pairs across a soft line break but never across a blank line, out of the
 * block it is in, or from one table cell into the next — so a paragraph is one
 * scan with its `>` markers and list markers off each line (a newline is
 * whitespace to the flanking rule exactly as a space is), a line that opens a
 * block of its own starts a new scan, and a table row is one scan per cell.
 */
function scans(masked: string): string[] {
  const out: string[] = []
  let block: string[] = []
  const flush = () => {
    if (block.length > 0) out.push(...unitsOf(block))
    block = []
  }
  for (const raw of masked.split('\n')) {
    if (raw.trim() === '') {
      flush()
      continue
    }
    const line = raw.replace(QUOTE, '')
    if (MARKER.test(line) || HEADING.test(line)) flush()
    block.push(line.replace(MARKER, ''))
  }
  flush()
  return out
}

const QUOTE = /^(?:\s*>)*\s*/
const MARKER = /^(?:[-+*]|\d+[.)])(?=\s)\s*/
const HEADING = /^#{1,6}(?=\s|$)/

/** A block's scans: its cells if it is a table, the whole of it if it is not. */
function unitsOf(lines: string[]): string[] {
  if (lines.length > 1 && isDelimiterRow(lines[1])) return lines.flatMap(cellsOf)
  return [lines.join('\n')]
}

const DELIMITER_CELL = /^\s*:?-+:?\s*$/

function isDelimiterRow(line: string): boolean {
  const cells = cellsOf(line).filter((cell) => cell.trim() !== '')
  return cells.length > 0 && cells.every((cell) => DELIMITER_CELL.test(cell))
}

/** A row's cells, split on the pipes that are markup rather than text. */
function cellsOf(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && i + 1 < line.length) {
      cell += line.slice(i, i + 2)
      i += 1
    } else if (line[i] === '|') {
      cells.push(cell)
      cell = ''
    } else {
      cell += line[i]
    }
  }
  cells.push(cell)
  return cells
}

/**
 * Whether this stretch of text holds a lone tilde that opens and a later one
 * that closes — GFM's flanking rule, which is CommonMark's.
 *
 * `~~` runs are the native parser's and are skipped whole, and a tilde the
 * writer escaped is text they already spelled out: escaped by an odd number of
 * backslashes, since `\\~` is an escaped backslash in front of a live tilde.
 */
function pairs(text: string): boolean {
  const lone = [...text.matchAll(/~+/g)]
    .filter((run) => run[0].length === 1 && !escaped(text, run.index))
    .map((run) => run.index)
  for (const open of lone) {
    if (!flanking(text, open, 1)) continue
    if (lone.some((close) => close > open && flanking(text, close, -1))) return true
  }
  return false
}

function escaped(text: string, at: number): boolean {
  let slashes = 0
  while (at - slashes > 0 && text[at - slashes - 1] === '\\') slashes += 1
  return slashes % 2 === 1
}

/** Left-flanking (`side` 1) or right-flanking (`side` -1), CommonMark's rule. */
function flanking(text: string, at: number, side: number): boolean {
  const [near, far] = side > 0 ? [text[at + 1], text[at - 1]] : [text[at - 1], text[at + 1]]
  const blank = (char: string | undefined) => char === undefined || /\s/.test(char)
  const mark = (char: string | undefined) => char !== undefined && PUNCTUATION.test(char)
  return !blank(near) && (!mark(near) || blank(far) || mark(far))
}

/**
 * The first construct in the tree the dialect has no room for.
 *
 * Depth-first through `children`, because an inline token's offenders live
 * there and the *first* one is the one the notice names. A list the task-list
 * rule could not hold names itself on the token it marked.
 */
function firstUnrepresentable(tokens: Token[]): string | null {
  for (const [index, token] of tokens.entries()) {
    const marked = token.attrGet?.(UNREPRESENTABLE_ATTR)
    if (marked) return marked
    const named = UNREPRESENTABLE_NAMES[token.type]
    if (named) return named
    if (token.type === 'text' && TAG.test(token.content)) return 'raw HTML'
    if (ITEM_OPENS.has(token.type) && BLOCK_FIRST.has(tokens[index + 1]?.type)) {
      return 'a list item that starts with a code block or quote'
    }
    if (token.children) {
      const nested = firstUnrepresentable(token.children)
      if (nested !== null) return nested
    }
  }
  return null
}

/**
 * An item whose first block is not a paragraph, which the schema cannot hold.
 *
 * `listItem` is `paragraph block*`, so ProseMirror fills in a paragraph the
 * writer never typed and the quote or the fence is pushed onto a line of its
 * own underneath the marker — the item comes apart. A nested list is the one
 * thing that survives it (`- - a`), because the empty paragraph can be left
 * unwritten and the inner list stays on the marker's line; a quote or a fence
 * cannot, so the document is declined instead of rearranged.
 */
const ITEM_OPENS = new Set(['list_item_open', 'task_item_open'])
const BLOCK_FIRST = new Set([
  'fence',
  'code_block',
  'blockquote_open',
  'heading_open',
  'table_open',
])
