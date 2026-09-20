import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'

/**
 * GFM task lists, without a single byte of HTML.
 *
 * The plugin everyone reaches for (`markdown-it-task-lists`) turns a checkbox
 * into `html_inline` tokens, and a `MarkdownParser` has no token spec for
 * those — so the checkbox would either crash the parse or arrive as raw HTML
 * in a dialect that forbids it (§2). This rule does the other thing: it takes
 * the `[ ] ` or `[x] ` off the front of the item's first paragraph and renames
 * the list's own tokens, so the parser sees `task_list` / `task_item` — token
 * types of their own, with the answer as an attribute — rather than a bullet
 * list it would have to re-type afterwards.
 *
 * Renaming rather than annotating because a `ParseSpec` maps one token type to
 * one node type, and TipTap's `bulletList` has no attribute to carry the flag
 * on: an extra key handed to `getAttrs` is dropped by ProseMirror, so the
 * signal would not survive the parse at all.
 *
 * The list is decided by its *first* item, which is the rule GFM renders by: a
 * list that opens with a checkbox is a task list and every item in it is a task
 * item, and one that does not is an ordinary bullet list whose `[ ]` is prose.
 * Only ever the first inline child of an item, and only when the marker is
 * followed by a space: `- [x]` with nothing after it is a link reference
 * somebody is half-way through typing.
 */
const MARKER = /^\[([ xX])\] /

export function taskLists(md: MarkdownIt): void {
  md.core.ruler.after('inline', 'quillet_task_lists', (state) => {
    const tokens = state.tokens
    for (let i = 0; i < tokens.length; i++) {
      if (tokens[i].type !== 'bullet_list_open') continue
      const items = itemsOf(tokens, i)
      if (items.length === 0 || checkedAt(tokens, items[0]) === null) continue

      tokens[i].type = 'task_list_open'
      tokens[closeOf(tokens, i)].type = 'task_list_close'
      for (const item of items) {
        const checked = checkedAt(tokens, item)
        if (checked !== null) strip(tokens, item)
        tokens[item].type = 'task_item_open'
        tokens[closeOf(tokens, item)].type = 'task_item_close'
        tokens[item].attrSet('data-checked', checked === true ? 'true' : 'false')
      }
    }
    return false
  })
}

/** The matching `_close`: markdown-it gives an open and its close one `level`. */
function closeOf(tokens: Token[], open: number): number {
  for (let i = open + 1; i < tokens.length; i++)
    if (tokens[i].level === tokens[open].level) return i
  return tokens.length - 1
}

/** The list's own items, never an item of a list nested inside one of them. */
function itemsOf(tokens: Token[], open: number): number[] {
  const items: number[] = []
  const close = closeOf(tokens, open)
  for (let i = open + 1; i < close; i++) {
    if (tokens[i].type === 'list_item_open' && tokens[i].level === tokens[open].level + 1)
      items.push(i)
  }
  return items
}

/**
 * `true`, `false`, or `null` when this item carries no checkbox at all.
 *
 * `paragraph_open`, `inline` is the shape of an item whose first block is a
 * paragraph; anything else (a nested list first, a code block) is not a task
 * item however it starts. The marker is checked on the inline token *and* on
 * its first text child, so `- *[x]* a` — where the brackets are inside a mark —
 * is prose, not a checkbox.
 */
function checkedAt(tokens: Token[], item: number): boolean | null {
  const inline = tokens[item + 2]
  if (tokens[item + 1]?.type !== 'paragraph_open' || inline?.type !== 'inline') return null
  const match = MARKER.exec(inline.content)
  if (!match) return null
  const first = inline.children?.[0]
  if (!first || first.type !== 'text' || !MARKER.test(first.content)) return null
  return match[1] !== ' '
}

/** Take the checkbox off the front of the item's text. */
function strip(tokens: Token[], item: number): void {
  const inline = tokens[item + 2]
  const first = inline.children?.[0]
  const match = MARKER.exec(inline.content)
  if (!first || !match) return
  first.content = first.content.slice(match[0].length)
  inline.content = inline.content.slice(match[0].length)
}
