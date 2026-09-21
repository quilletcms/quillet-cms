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
  if (singleTildeStrike(masked)) return { representable: false, what: 'single-tilde strikethrough' }

  try {
    return { representable: true, canonical: roundTrip(markdown) === markdown }
  } catch {
    // A token with no spec, which is the same answer in different words: the
    // parser could not hold it, so the editor must not be offered.
    return { representable: false, what: 'Markdown this editor does not know' }
  }
}

/**
 * `~one~`, which GFM strikes through and this dialect cannot write.
 *
 * markdown-it reads only `~~two~~`, so a lone pair arrives as text and is
 * written back escaped — a struck-through phrase turned into literal tildes on
 * the page. Teaching the parser the single form was tried and withdrawn: it
 * has to be a *pairing* decision, and every cheap approximation of one turned
 * a home directory or an approximate price into markup. So the editor declines
 * the document instead, and nothing else about a tilde changes.
 *
 * Flanking as GFM defines it, per line, over the code-masked source: a `~` may
 * open only when what follows is not whitespace (and not punctuation, unless
 * what precedes it is whitespace or punctuation), and may close only under the
 * mirror of that rule. `~~` runs are the native parser's and are skipped whole,
 * and a backslash-escaped tilde is text the writer already spelled out.
 */
const PUNCTUATION = /[!-/:-@[-`{-~]/

function singleTildeStrike(masked: string): boolean {
  for (const line of masked.split('\n')) {
    const lone = [...line.matchAll(/~+/g)]
      .filter((run) => run[0].length === 1 && line[run.index - 1] !== '\\')
      .map((run) => run.index)
    for (const open of lone) {
      if (!flanking(line, open, 1)) continue
      if (lone.some((close) => close > open && flanking(line, close, -1))) return true
    }
  }
  return false
}

/** Left-flanking (`side` 1) or right-flanking (`side` -1), CommonMark's rule. */
function flanking(line: string, at: number, side: number): boolean {
  const [near, far] = side > 0 ? [line[at + 1], line[at - 1]] : [line[at - 1], line[at + 1]]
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
