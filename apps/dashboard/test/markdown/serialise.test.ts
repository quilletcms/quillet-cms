import { describe, expect, it } from 'vitest'
import type { Node } from '@tiptap/pm/model'
import { markdownSchema } from '@/lib/markdown/extensions'
import { MARKERS, serialiseMarkdown } from '@/lib/markdown/serialise'
import { roundTrip } from '@/lib/markdown/round-trip'

const { nodes, marks } = markdownSchema

const doc = (...content: Node[]) => markdownSchema.topNodeType.create(null, content)
const para = (...content: Node[]) => nodes.paragraph.create(null, content)
const text = (value: string, ...names: string[]) =>
  markdownSchema.text(
    value,
    names.map((name) => marks[name].create(null)),
  )
const item = (text: string) => nodes.listItem.create(null, para(markdownSchema.text(text)))
const task = (text: string, checked: boolean) =>
  nodes.taskItem.create({ checked }, para(markdownSchema.text(text)))

/** The document as the string the writer's file would hold. */
const write = (...content: Node[]) => serialiseMarkdown(doc(...content))

describe('the markers the serialiser emits', () => {
  // Field by field rather than as one object, so a library upgrade that changed
  // a default names the construct it changed.
  it.each([
    ['bold', '**'],
    ['italic', '*'],
    ['strike', '~~'],
    ['code', '`'],
    ['bullet', '-'],
    ['orderedDelimiter', '.'],
    ['fence', '```'],
    ['quote', '> '],
    ['rule', '---'],
    ['hardBreak', '\\'],
    ['taskUnchecked', '- [ ] '],
    ['taskChecked', '- [x] '],
    ['bulletIndent', '  '],
    ['orderedIndent', '   '],
  ])('pins %s', (name, marker) => {
    expect(MARKERS[name as keyof typeof MARKERS]).toBe(marker)
  })

  it('is frozen, so nothing can reach in and change a body’s spelling at runtime', () => {
    expect(Object.isFrozen(MARKERS)).toBe(true)
  })

  it('writes italics with a star and bullets with a dash, whatever the library prefers', () => {
    // prosemirror-markdown's defaults are `_` and `*`. Both are valid GFM and
    // neither is the contract, so both are pinned — a change here would
    // rewrite every stored body on its next save.
    expect(MARKERS.italic).toBe('*')
    expect(MARKERS.bullet).toBe('-')
    expect(roundTrip('_a_\n')).toBe('*a*\n')
    expect(roundTrip('* a\n')).toBe('- a\n')
  })
})

describe('one serialisation per marker', () => {
  it('bold, italic, strike and code', () => {
    expect(write(para(text('a', 'bold')))).toBe('**a**\n')
    expect(write(para(text('a', 'italic')))).toBe('*a*\n')
    expect(write(para(text('a', 'strike')))).toBe('~~a~~\n')
    expect(write(para(text('a', 'code')))).toBe('`a`\n')
  })

  it('a link, with and without a title', () => {
    const bare = marks.link.create({ href: 'https://example.com' })
    expect(write(para(markdownSchema.text('a', [bare])))).toBe('[a](https://example.com)\n')
    const titled = marks.link.create({ href: 'https://example.com', title: 'Home' })
    expect(write(para(markdownSchema.text('a', [titled])))).toBe(
      '[a](https://example.com "Home")\n',
    )
  })

  it('an image, with an empty alt and with a title', () => {
    expect(write(para(nodes.image.create({ src: 'a.png', alt: '' })))).toBe('![](a.png)\n')
    expect(write(para(nodes.image.create({ src: 'a.png', alt: 'A', title: 'T' })))).toBe(
      '![A](a.png "T")\n',
    )
  })

  it('headings one to six, always ATX', () => {
    for (const level of [1, 2, 3, 4, 5, 6]) {
      const heading = nodes.heading.create({ level }, markdownSchema.text('H'))
      expect(write(heading)).toBe(`${'#'.repeat(level)} H\n`)
    }
  })

  it('bullets with a dash, nested by two spaces', () => {
    expect(write(nodes.bulletList.create(null, [item('One'), item('Two')]))).toBe('- One\n- Two\n')
    const inner = nodes.bulletList.create(null, [item('Child')])
    const outer = nodes.listItem.create(null, [para(markdownSchema.text('Parent')), inner])
    expect(write(nodes.bulletList.create(null, [outer]))).toBe(
      `- Parent\n${MARKERS.bulletIndent}- Child\n`,
    )
  })

  it('an ordered list with a dot, nested by three spaces', () => {
    expect(write(nodes.orderedList.create(null, [item('One'), item('Two')]))).toBe(
      '1. One\n2. Two\n',
    )
    const inner = nodes.orderedList.create(null, [item('Child')])
    const outer = nodes.listItem.create(null, [para(markdownSchema.text('Parent')), inner])
    expect(write(nodes.orderedList.create(null, [outer]))).toBe(
      `1. Parent\n${MARKERS.orderedIndent}1. Child\n`,
    )
  })

  it('a task list, unchecked and checked, with a lower-case x', () => {
    const list = nodes.taskList.create(null, [task('No', false), task('Yes', true)])
    expect(write(list)).toBe(`${MARKERS.taskUnchecked}No\n${MARKERS.taskChecked}Yes\n`)
  })

  it('a quote, a rule, a fence and a hard break', () => {
    expect(write(nodes.blockquote.create(null, para(markdownSchema.text('Q'))))).toBe('> Q\n')
    expect(write(nodes.horizontalRule.create())).toBe('---\n')
    expect(write(nodes.codeBlock.create({ language: 'ts' }, markdownSchema.text('a')))).toBe(
      '```ts\na\n```\n',
    )
    expect(write(nodes.codeBlock.create(null, markdownSchema.text('a')))).toBe('```\na\n```\n')
    expect(
      write(para(markdownSchema.text('a'), nodes.hardBreak.create(), markdownSchema.text('b'))),
    ).toBe('a\\\nb\n')
  })

  it('a table, padded to its widest cell', () => {
    const cell = (type: string, value: string, align: string | null = null) =>
      nodes[type].create({ align }, para(markdownSchema.text(value)))
    const table = nodes.table.create(null, [
      nodes.tableRow.create(null, [
        cell('tableHeader', 'Name', 'left'),
        cell('tableHeader', 'N', 'right'),
      ]),
      nodes.tableRow.create(null, [cell('tableCell', 'A'), cell('tableCell', '22')]),
    ])
    // The delimiter keeps its own three-dash minimum where a column is
    // narrower than it; the pipes do not have to line up for GFM to read it.
    expect(write(table)).toBe('| Name |  N |\n| :--- | --: |\n| A    | 22 |\n')
  })

  it('escapes only what would otherwise open markup', () => {
    expect(write(para(markdownSchema.text('A *star* and a [bracket] and a `tick`.')))).toBe(
      'A \\*star\\* and a \\[bracket\\] and a \\`tick\\`.\n',
    )
    // An entity and a tag-shaped `<` are markup to the SDK's renderer; a lone
    // `&` and a `<` before a space are prose and come back untouched.
    expect(write(para(markdownSchema.text('Tom & Jerry, 3 < 4')))).toBe('Tom & Jerry, 3 < 4\n')
    expect(write(para(markdownSchema.text('&amp; and <span>')))).toBe('\\&amp; and \\<span>\n')
  })

  it('widens a fence past the backticks the code itself holds', () => {
    expect(write(nodes.codeBlock.create(null, markdownSchema.text('```')))).toBe(
      '````\n```\n````\n',
    )
  })
})
