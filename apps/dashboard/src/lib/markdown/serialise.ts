import { MarkdownSerializer, type MarkdownSerializerState } from 'prosemirror-markdown'
import type { Mark, Node } from '@tiptap/pm/model'
import { markdownSchema } from './extensions'

/**
 * The exact syntax of §2, in one place.
 *
 * Every one of these is a decision the contract makes rather than a default
 * the library happens to have: `prosemirror-markdown` writes `_italic_` and
 * `*` bullets out of the box, both of which are valid GFM and neither of which
 * is what a Quillet body holds. A library upgrade that changed one would
 * rewrite every stored document on its next save, so the values are written
 * here and asserted one by one in `serialise.test.ts`.
 */
export const MARKERS = Object.freeze({
  bold: '**',
  italic: '*',
  strike: '~~',
  code: '`',
  bullet: '-',
  orderedDelimiter: '.',
  fence: '```',
  quote: '> ',
  rule: '---',
  hardBreak: '\\',
  taskUnchecked: '- [ ] ',
  taskChecked: '- [x] ',
  bulletIndent: '  ',
  orderedIndent: '   ',
} as const)

/**
 * The two characters the contract escapes that `MarkdownSerializerState.esc`
 * does not, and only where they would open markup.
 *
 * An entity (`&amp;`) and a tag-shaped `<` are the shapes the SDK's pipeline
 * reads as markup; a lone `&` or a `<` before a space is prose and is left
 * alone, so ordinary writing comes back out as it went in. The library already
 * escapes `` ` `` `*` `_` `[` `]` `~` `\` and the line-leading `#`, `-`, `+`
 * and `1.`, which is the rest of the list.
 */
const ESCAPE_EXTRA = /&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#[xX][0-9a-fA-F]+);|<(?=[a-zA-Z!/?])/g

/** The minimum width of a table's delimiter row, `| --- |`. */
const DELIMITER_MINIMUM = 3

type Aligns = ('left' | 'center' | 'right' | null)[]

const NODE_SERIALISERS: Record<
  string,
  (state: MarkdownSerializerState, node: Node, parent: Node, index: number) => void
> = {
  paragraph(state, node) {
    state.renderInline(node)
    endLine(state)
    state.closeBlock(node)
  },
  heading(state, node) {
    state.write(`${state.repeat('#', node.attrs.level as number)} `)
    state.renderInline(node, false)
    endLine(state)
    state.closeBlock(node)
  },
  blockquote(state, node) {
    state.wrapBlock(MARKERS.quote, null, node, () => state.renderContent(node))
  },
  horizontalRule(state, node) {
    state.write(MARKERS.rule)
    state.closeBlock(node)
  },
  bulletList(state, node) {
    // `renderList` reads `node.attrs.tight` in preference to the serialiser's
    // option, which is how a loose list keeps its blank lines.
    state.renderList(node, MARKERS.bulletIndent, () => `${MARKERS.bullet} `)
  },
  orderedList(state, node) {
    // Three spaces for `1.`–`9.`, and the marker's own width past that: a
    // continuation line indented less than the marker is a new list, not a
    // nested one, so `10.` earns its fourth space.
    const start = (node.attrs.start as number | null) ?? 1
    const digits = String(start + node.childCount - 1).length
    const width = Math.max(digits + 2, MARKERS.orderedIndent.length)
    state.renderList(node, state.repeat(' ', width), (i) => {
      const number = String(start + i)
      return `${state.repeat(' ', width - 2 - number.length)}${number}${MARKERS.orderedDelimiter} `
    })
  },
  listItem(state, node) {
    // `listItem` is `paragraph block*`, so ProseMirror fills an item that opens
    // with something else — `- - a` opens with a nested list — with an empty
    // paragraph of its own. Writing it would put the marker on a line by
    // itself and the list underneath it, which is a different document.
    const first = node.firstChild
    if (node.childCount > 1 && first?.type.name === 'paragraph' && first.content.size === 0) {
      node.forEach((child, _offset, index) => {
        if (index > 0) state.render(child, node, index)
      })
      return
    }
    state.renderContent(node)
  },
  taskList(state, node) {
    state.renderList(node, MARKERS.bulletIndent, (i) =>
      node.child(i).attrs.checked ? MARKERS.taskChecked : MARKERS.taskUnchecked,
    )
  },
  taskItem(state, node) {
    state.renderContent(node)
  },
  codeBlock(state, node) {
    // Never an indented block, and a fence wider than the widest run inside it
    // — a body holding ``` is why `MARKERS.fence` is a minimum, not a constant.
    // An empty block writes its two fences and nothing between them: the blank
    // line a naive `text('')` leaves behind is a line of content nobody typed.
    const fence = fenceFor(node.textContent)
    state.write(fence + ((node.attrs.language as string | null) ?? '') + '\n')
    if (node.textContent) {
      state.text(node.textContent, false)
      state.write('\n')
    }
    state.write(fence)
    state.closeBlock(node)
  },
  hardBreak(state, node, parent, index) {
    // A run of hard breaks at the end of a paragraph would be trailing markup
    // with nothing after it, so only a break with content behind it is written.
    for (let i = index + 1; i < parent.childCount; i++) {
      if (parent.child(i).type !== node.type) {
        state.write(`${MARKERS.hardBreak}\n`)
        return
      }
    }
  },
  image(state, node) {
    const src = String(node.attrs.src).replace(/[()]/g, '\\$&')
    state.write(`![${state.esc(String(node.attrs.alt ?? ''))}](${src}${title(node.attrs.title)})`)
  },
  text(state, node) {
    const reading = state as MarkdownSerializerState & { atBlockStart: boolean }
    state.text(looseTildes(state.esc(node.text ?? '', reading.atBlockStart)), false)
  },
  table: serialiseTable,
  // Reached only through `serialiseTable`, which renders a cell's blocks with
  // a serialiser of its own; these exist so a stray cell cannot throw.
  tableRow(state, node) {
    state.renderContent(node)
  },
  tableHeader(state, node) {
    state.renderContent(node)
  },
  tableCell(state, node) {
    state.renderContent(node)
  },
}

const MARK_SERIALISERS = {
  bold: { open: MARKERS.bold, close: MARKERS.bold, mixable: true, expelEnclosingWhitespace: true },
  italic: {
    open: MARKERS.italic,
    close: MARKERS.italic,
    mixable: true,
    expelEnclosingWhitespace: true,
  },
  strike: {
    open: MARKERS.strike,
    close: MARKERS.strike,
    mixable: true,
    expelEnclosingWhitespace: true,
  },
  code: {
    open: (_state: MarkdownSerializerState, _mark: Mark, parent: Node, index: number) =>
      backticksFor(parent.child(index), -1),
    close: (_state: MarkdownSerializerState, _mark: Mark, parent: Node, index: number) =>
      backticksFor(parent.child(index - 1), 1),
    escape: false,
  },
  // Written by hand because the library's link mark emits `<https://…>` for a
  // link whose text is its own href, and the contract has one link syntax.
  link: {
    open: () => '[',
    close: (_state: MarkdownSerializerState, mark: Mark) =>
      `](${String(mark.attrs.href).replace(/[()"]/g, '\\$&')}${title(mark.attrs.title)})`,
    mixable: true,
  },
}

const serializer = new MarkdownSerializer(NODE_SERIALISERS, MARK_SERIALISERS, {
  escapeExtraCharacters: ESCAPE_EXTRA,
  hardBreakNodeName: 'hardBreak',
})

/**
 * The document as the string that will be stored.
 *
 * `tightLists: true` and one trailing newline: a Markdown body is a file, and
 * a file ends in a newline exactly once. Trailing spaces are dropped by the
 * construct that would have written them (`endLine`), never by a second pass
 * over the finished string — a hard break is `\` here precisely so that no
 * construct depends on invisible whitespace surviving an editor, a linter or a
 * copy-paste, and the one place whitespace *is* content is a fenced block,
 * which is why nothing walks over the whole document looking for it.
 */
export function serialiseMarkdown(doc: Node): string {
  return `${serializer.serialize(doc, { tightLists: true }).replace(/\n+$/, '')}\n`
}

/**
 * The tildes the library escaped that open nothing, put back.
 *
 * `esc` escapes every `~` it sees, which turns a home directory into `\~/dir`
 * and an approximation into `\~5` — prose the writer would not recognise. A
 * tilde is only ever markup as one end of a pair, and escaping either end
 * breaks the pair, so only a tilde that could *close* one is kept escaped:
 * that is a tilde with a non-space behind it, which is GFM's right-flanking
 * rule read the cheap way. `~x~` typed as text still comes back as `~x\~`,
 * and a home directory comes back as itself.
 */
const ESCAPED_TILDE = /\\~/g

function looseTildes(escaped: string): string {
  return escaped.replace(ESCAPED_TILDE, (match, at: number) => {
    const before = at === 0 ? '' : escaped[at - 1]
    return before === '' || /\s/.test(before) ? '~' : match
  })
}

/**
 * The line just written, without the whitespace nobody can see at the end of it.
 *
 * Called where a construct finishes its own line rather than over the finished
 * document, because the finished document cannot be read back safely: a
 * paragraph may open with a code span wide enough to look like a fence, and a
 * second pass that mistook one for the other would strip the whitespace inside
 * a real code block — the writer's content — while leaving `- ` on an empty
 * item. `out` is the string the state is building; there is no public seam for
 * this, and nothing else in the file reaches for it.
 */
function endLine(state: MarkdownSerializerState): void {
  const writing = state as MarkdownSerializerState & { out: string }
  writing.out = writing.out.replace(/[ \t]+$/, '')
}

/** ` "A title"`, or nothing at all — the optional tail of a link or an image. */
function title(value: unknown): string {
  return value ? ` "${String(value).replace(/"/g, '\\"')}"` : ''
}

/** Three backticks, or one more than the longest run the code itself holds. */
function fenceFor(code: string): string {
  const runs = code.match(/`+/g) ?? []
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0)
  return '`'.repeat(Math.max(MARKERS.fence.length, longest + 1))
}

/**
 * The backtick run that can hold this text, padded where it needs to be.
 *
 * A span is padded when its content would otherwise touch a backtick, and also
 * when it starts or ends in a space: CommonMark strips one space from each end
 * of a span that has one at both, so `` ` x ` `` means `x` and a span that
 * really means ` x ` has to say so twice. Without the second pad the span would
 * lose a space on every save rather than settling in one pass.
 */
function backticksFor(node: Node, side: number): string {
  const text = node.isText ? (node.text ?? '') : ''
  const longest = (text.match(/`+/g) ?? []).reduce((max, run) => Math.max(max, run.length), 0)
  const ticks = MARKERS.code.repeat(longest + 1)
  const pad = longest > 0 || (/^[ \n]/.test(text) && /[ \n]$/.test(text))
  if (!pad) return ticks
  return side > 0 ? ` ${ticks}` : `${ticks} `
}

/**
 * A GFM table, measured and padded by hand.
 *
 * `MarkdownSerializerState` has no table of its own, and a row written as
 * ordinary blocks would come out as paragraphs. The columns are padded to their
 * widest cell so the stored Markdown is readable as text — which is half of why
 * the body is Markdown at all — and the delimiter row keeps its own minimum of
 * three dashes, because `| - |` is not a table.
 */
function serialiseTable(state: MarkdownSerializerState, node: Node): void {
  const rows: string[][] = []
  node.forEach((row) => {
    const cells: string[] = []
    row.forEach((cell) => cells.push(cellText(cell)))
    rows.push(cells)
  })
  if (rows.length === 0) return

  const columns = rows.reduce((max, row) => Math.max(max, row.length), 0)
  const aligns: Aligns = []
  node.firstChild?.forEach((cell) => aligns.push(cell.attrs.align ?? null))
  const widths = Array.from({ length: columns }, (_, i) =>
    Math.max(1, ...rows.map((row) => (row[i] ?? '').length)),
  )

  const write = (line: string) => {
    state.write(line)
    endLine(state)
    state.ensureNewLine()
  }
  write(row(rows[0], widths, aligns))
  write(`| ${widths.map((w, i) => delimiter(aligns[i], w)).join(' | ')} |`)
  for (const cells of rows.slice(1)) write(row(cells, widths, aligns))
  state.closeBlock(node)
}

/** One row, every cell padded to its column and set the way the column is aligned. */
function row(cells: string[], widths: number[], aligns: Aligns): string {
  return `| ${widths.map((width, i) => pad(cells[i] ?? '', width, aligns[i])).join(' | ')} |`
}

function pad(text: string, width: number, align: Aligns[number]): string {
  const slack = width - text.length
  if (align === 'right') return ' '.repeat(slack) + text
  if (align === 'center') {
    const left = Math.floor(slack / 2)
    return ' '.repeat(left) + text + ' '.repeat(slack - left)
  }
  return text + ' '.repeat(slack)
}

/** `---`, `:--`, `:-:` or `--:`, widened with dashes to the column. */
function delimiter(align: Aligns[number], width: number): string {
  const dashes = Math.max(DELIMITER_MINIMUM, width) - (align === 'center' ? 2 : align ? 1 : 0)
  const body = '-'.repeat(Math.max(1, dashes))
  if (align === 'left') return `:${body}`
  if (align === 'right') return `${body}:`
  if (align === 'center') return `:${body}:`
  return body
}

/**
 * A cell's content as one line of inline Markdown.
 *
 * Through a whole serialisation of a one-cell document rather than the state
 * we are inside, because a cell's text has to be measured before the row can be
 * written and the state writes straight to its output.
 */
function cellText(cell: Node): string {
  const doc = markdownSchema.topNodeType.create(null, cell.content)
  return serializer
    .serialize(doc, { tightLists: true })
    .trim()
    .replace(/\n+/g, ' ')
    .replace(/\|/g, '\\|')
}
