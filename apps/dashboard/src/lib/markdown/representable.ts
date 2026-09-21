import type Token from 'markdown-it/lib/token.mjs'
import { maskCode } from './mask'
import { markdownIt } from './parse'
import { renderEqual, renderTree } from './render'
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
 * The notice for a document the round trip would redraw.
 *
 * The answer of last resort, and the only one that needs no shape to recognise:
 * whatever the construct was, the page it makes is not the page it would make
 * again. Named here so the corpus and the check can agree on the word.
 */
export const WOULD_CHANGE = 'Markdown the visual editor would change'

/**
 * The shapes that survive `html: false` and a plugin-less parse as plain text.
 *
 * Kept for the *name* alone. The verdict below no longer rests on any of them:
 * a document is refused because rendering it after the round trip gives a
 * different page, which is what §2 means by representable. But a writer told
 * only that "the visual editor would change" this document learns nothing, so
 * the constructs this editor is known to have no node for are recognised first
 * and get to name themselves. Footnotes, math and definition lists need no
 * plugin to be *recognised* here, only to be parsed.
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
 * §2's question is asked literally: parse, write back, render both through the
 * pipeline the preview runs, and compare the pages. Four rounds of trying to
 * predict the answer from the source — which tilde pairs, which runs, in which
 * stretch of text — each fixed some documents and broke others, because the
 * prediction was a second Markdown parser written in regular expressions. The
 * real parser is right there; asking it costs one more render and cannot drift
 * from the truth it is approximating.
 *
 * The named checks run first only so the notice can say what is wrong. The
 * comment check runs before the token scan because a comment is raw HTML too,
 * and `an HTML comment` is the more useful half of that truth to put in front
 * of a writer.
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

  try {
    const written = roundTrip(markdown)
    // The rendering is inside the `try` with the round trip on purpose: a
    // pipeline that cannot hold this body is the same answer as a serialiser
    // that cannot, and neither may reach the writer as a crash.
    if (!renderEqual(renderTree(written), renderTree(markdown))) {
      return { representable: false, what: WOULD_CHANGE }
    }
    return { representable: true, canonical: written === markdown }
  } catch {
    // A token with no spec, which is the same answer in different words: the
    // parser could not hold it, so the editor must not be offered.
    return { representable: false, what: 'Markdown this editor does not know' }
  }
}

/**
 * The cheap half of the answer, for a body the visual editor is holding and
 * wrote itself.
 *
 * Everything above it has already been decided: such a body is in the editor,
 * so whether Visual can be *offered* is not a live question, and the tab gate
 * does not ask it while Visual is on screen. The one thing still read is
 * `canonical`, which is the round trip alone — so the two renders the full
 * check makes, which are two more `micromark` parses of the whole body, are
 * not made. On a 40 KB document that is the difference between a keystroke
 * costing tens of milliseconds and costing a few.
 *
 * The `try` is the same promise the full check makes: a serialiser that cannot
 * hold a body answers in the notice's words and never as a crash.
 */
export function canonicalityOf(markdown: string): Representability {
  try {
    return { representable: true, canonical: roundTrip(markdown) === markdown }
  } catch {
    return { representable: false, what: 'Markdown this editor does not know' }
  }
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
