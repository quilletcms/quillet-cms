import MarkdownIt from 'markdown-it'
import { MarkdownParser, type ParseSpec } from 'prosemirror-markdown'
import type Token from 'markdown-it/lib/token.mjs'
import type { Delimiter } from 'markdown-it/lib/rules_inline/state_inline.mjs'
import type { Node } from '@tiptap/pm/model'
import { markdownSchema } from './extensions'
import { taskLists } from './task-lists'

/**
 * The one `markdown-it` this feature parses with, GFM-shaped.
 *
 * `html: false` is the contract rather than a setting: a dialect that never
 * emits raw HTML must never *read* it either, or a paste would round-trip
 * markup the SDK's sanitiser strips. With it off, `markdown-it` hands raw HTML
 * back as ordinary text, and `representabilityOf` catches it before the editor
 * is offered at all.
 *
 * `linkify: false` because a bare URL is a bare URL: turning it into a link
 * would be the parser inventing a mark the body never carried, and the
 * serialiser would then write brackets nobody typed.
 *
 * Tables and strikethrough are markdown-it's own GFM defaults; task lists are
 * ours (`task-lists.ts`).
 */
export function markdownIt(): MarkdownIt {
  return new MarkdownIt('commonmark', { html: false, linkify: false, typographer: false })
    .enable(['table', 'strikethrough'])
    .use(singleTildeStrike)
    .use(taskLists)
    .use(tableCells)
}

/**
 * `~one~` as strikethrough, which GFM has and `markdown-it` does not.
 *
 * `remark-gfm` — the renderer this dialect is defined against — reads a single
 * tilde pair as `<del>`, and markdown-it's own rule insists on two. Left alone
 * the tildes would arrive as text and be written back escaped, turning a
 * struck-through phrase into literal tildes on the page.
 *
 * A delimiter rule rather than a rewrite of the source, because the question
 * "does this tilde open anything?" is the one thing a rewrite cannot answer:
 * `~/dir`, `~5` and a `~` inside a link destination all open nothing, and
 * doubling them blindly turned a home directory into strikethrough. Here
 * `scanDelims` decides it — a `~` opens only when it is left-flanking and
 * closes only when it is right-flanking — and the rule runs inside the inline
 * pipeline, so a tilde in a code span has already been eaten by the backtick
 * rule and one in a link destination is never reached by any inline rule at
 * all. markdown-it's own `strikethrough` postProcess then pairs what this
 * pushed, since it pairs by marker and does not care who pushed it.
 */
function singleTildeStrike(md: MarkdownIt): void {
  md.inline.ruler.before('strikethrough', 'quillet_single_tilde', (state, silent) => {
    if (silent || state.src.charCodeAt(state.pos) !== TILDE) return false
    const scanned = state.scanDelims(state.pos, true)
    // Two or more is the built-in rule's business, and it must stay its own so
    // `~~x~~` keeps parsing exactly as it always did.
    if (scanned.length !== 1) return false

    const token = state.push('text', '', 0)
    token.content = '~'
    state.delimiters.push({
      marker: TILDE,
      // Zero for the same reason the built-in uses zero: the "rule of three"
      // is an emphasis rule and a tilde is not emphasis.
      length: 0,
      token: state.tokens.length - 1,
      end: -1,
      open: scanned.can_open,
      close: scanned.can_close,
    })
    state.pos += 1
    return true
  })

  // GFM pairs a tilde run only with a run of its own length, and markdown-it's
  // pairing does not know that — left alone it would close `~~x~` on the lone
  // tilde. Run after the pairing and before the rule that acts on it, and undo
  // any pair whose two ends do not match.
  md.inline.ruler2.after('balance_pairs', 'quillet_single_tilde', (state) => {
    unpairMismatched(state.tokens, state.delimiters)
    for (const meta of state.tokens_meta) if (meta) unpairMismatched(state.tokens, meta.delimiters)
    return false
  })
}

const TILDE = 0x7e

function unpairMismatched(tokens: Token[], delimiters: Delimiter[]): void {
  for (const delimiter of delimiters) {
    if (delimiter.marker !== TILDE || delimiter.end === -1) continue
    const opener = tokens[delimiter.token]?.content ?? ''
    const closer = tokens[delimiters[delimiter.end].token]?.content ?? ''
    if (opener.length !== closer.length) delimiter.end = -1
  }
}

/**
 * A paragraph around each table cell's inline content.
 *
 * TipTap's `tableCell` holds `block+` — the same cell the editor lets a writer
 * put a list or a second paragraph in — while markdown-it hands a cell's text
 * straight to `th`/`td` with no block token between. ProseMirror cannot fill
 * that gap on its own: the cell node fails to build and the whole table arrives
 * empty, which is why this is a token rule rather than a fix in the serialiser.
 */
function tableCells(md: MarkdownIt): void {
  md.core.ruler.after('inline', 'quillet_table_cells', (state) => {
    const tokens = state.tokens
    // Backwards, so an insertion never moves a cell still to be visited.
    for (let i = tokens.length - 3; i >= 0; i--) {
      const type = tokens[i].type
      if (type !== 'th_open' && type !== 'td_open') continue
      if (tokens[i + 1]?.type !== 'inline') continue
      const level = tokens[i].level + 1
      const open = new state.Token('paragraph_open', 'p', 1)
      const close = new state.Token('paragraph_close', 'p', -1)
      open.hidden = true
      close.hidden = true
      open.level = level
      close.level = level
      tokens.splice(i + 2, 0, close)
      tokens.splice(i + 1, 0, open)
    }
    return false
  })
}

/**
 * Every token the dialect has, and nothing else.
 *
 * The absence of an entry is the representability check: `MarkdownParser`
 * throws on a token it has no spec for, and `html_block`, `html_inline`,
 * `footnote_ref` and the rest are exactly the tokens that are missing here.
 */
export const TOKENS: Record<string, ParseSpec> = {
  paragraph: { block: 'paragraph' },
  heading: { block: 'heading', getAttrs: (token) => ({ level: Number(token.tag.slice(1)) }) },
  blockquote: { block: 'blockquote' },
  hr: { node: 'horizontalRule' },
  hardbreak: { node: 'hardBreak' },
  softbreak: { ignore: true },
  fence: {
    block: 'codeBlock',
    getAttrs: (token) => ({ language: token.info.trim() || null }),
    noCloseToken: true,
  },
  code_block: { block: 'codeBlock', getAttrs: () => ({ language: null }), noCloseToken: true },
  bullet_list: {
    block: 'bulletList',
    getAttrs: (_token, tokens, i) => ({ tight: listIsTight(tokens, i) }),
  },
  ordered_list: {
    block: 'orderedList',
    getAttrs: (token, tokens, i) => ({
      start: Number(token.attrGet('start') ?? 1),
      tight: listIsTight(tokens, i),
    }),
  },
  list_item: { block: 'listItem' },
  // Renamed out of `bullet_list` / `list_item` by `task-lists.ts`, which is
  // where the docblock on the split lives.
  task_list: {
    block: 'taskList',
    getAttrs: (_token, tokens, i) => ({ tight: listIsTight(tokens, i) }),
  },
  task_item: {
    block: 'taskItem',
    getAttrs: (token) => ({ checked: token.attrGet('data-checked') === 'true' }),
  },
  image: {
    node: 'image',
    getAttrs: (token) => ({
      src: token.attrGet('src'),
      title: token.attrGet('title'),
      alt: token.children?.[0]?.content ?? '',
    }),
  },
  // `thead` and `tbody` are grouping the ProseMirror table does not have: the
  // rows between them are ordinary children of the table node, so the wrapper
  // tokens are skipped and their content still arrives.
  table: { block: 'table' },
  thead: { ignore: true },
  tbody: { ignore: true },
  tr: { block: 'tableRow' },
  th: {
    block: 'tableHeader',
    getAttrs: (token) => ({ align: alignmentOf(token.attrGet('style')) }),
  },
  td: {
    block: 'tableCell',
    getAttrs: (token) => ({ align: alignmentOf(token.attrGet('style')) }),
  },
  em: { mark: 'italic' },
  strong: { mark: 'bold' },
  s: { mark: 'strike' },
  link: {
    mark: 'link',
    getAttrs: (token) => ({ href: token.attrGet('href'), title: token.attrGet('title') }),
  },
  code_inline: { mark: 'code', noCloseToken: true },
}

/**
 * Whether the list is tight, which markdown-it records on the items' own
 * paragraphs: a tight item's `paragraph_open` is `hidden`, a loose one's is not.
 *
 * Read from the paragraphs rather than from the token after the list opens,
 * because an item can begin with something that is not a paragraph at all —
 * `- - a` opens a nested list first — and a list with no paragraphs of its own
 * has no blank lines to keep, so it is tight.
 */
function listIsTight(tokens: Token[], from: number): boolean {
  const level = tokens[from].level
  for (let i = from + 1; i < tokens.length && tokens[i].level > level; i++) {
    if (tokens[i].level === level + 2 && tokens[i].type === 'paragraph_open' && !tokens[i].hidden) {
      return false
    }
  }
  return true
}

/** `text-align:right` → `right`, and nothing → `null` (the default column). */
function alignmentOf(style: string | null): 'left' | 'center' | 'right' | null {
  if (style === null) return null
  const match = /text-align:\s*(left|center|right)/.exec(style)
  return match ? (match[1] as 'left' | 'center' | 'right') : null
}

const parser = new MarkdownParser(markdownSchema, markdownIt(), TOKENS)

/**
 * The stored string as a ProseMirror document.
 *
 * Throws where `representabilityOf` would have said no, so every caller checks
 * first: this is the parse the editor mounts, and a throw here is a document
 * the editor was never supposed to be offered for.
 */
export function parseMarkdown(markdown: string): Node {
  return parser.parse(markdown)
}
