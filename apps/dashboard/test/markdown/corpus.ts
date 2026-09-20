/**
 * The canonical corpus: Markdown written exactly as the serialiser writes it.
 *
 * `serialise(parse(md)) === md` for every entry, which is the guarantee the
 * whole feature stands on — a document that opens in Visual and is closed
 * without an edit is byte-for-byte the document that was stored, so autosave
 * has nothing to save and no version is invented (spec §3.1, §8.2).
 */
export const CANONICAL: Record<string, string> = {
  headings: '# One\n\n## Two\n\n### Three\n\n#### Four\n\n##### Five\n\n###### Six\n',
  paragraphs: 'First paragraph.\n\nSecond paragraph.\n',
  marks: 'A **bold** and an *italic* and a ~~strike~~ and a `code` word.\n',
  nestedMarks: '***Both*** at once, and **bold with *italic* inside**.\n',
  link: 'See [the docs](https://example.com/docs).\n',
  linkTitle: 'See [the docs](https://example.com/docs "The docs").\n',
  image: '![A dot](https://cdn.example.com/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa)\n',
  imageNoAlt: '![](https://cdn.example.com/dot.png)\n',
  imageTitle: '![A dot](https://cdn.example.com/dot.png "A dot")\n',
  bullets: '- One\n- Two\n- Three\n',
  nestedBullets: '- One\n  - One a\n  - One b\n- Two\n',
  ordered: '1. One\n2. Two\n3. Three\n',
  nestedOrdered: '1. One\n   1. One a\n   2. One b\n2. Two\n',
  mixedNesting: '- One\n  1. One a\n  2. One b\n- Two\n',
  tasks: '- [ ] Not done\n- [x] Done\n',
  tasksNested: '- [ ] Parent\n  - [x] Child\n',
  quote: '> A quotation.\n>\n> Its second paragraph.\n',
  quoteNested: '> Outer.\n>\n> > Inner.\n',
  code: '```ts\nconst a = 1\n```\n',
  codeNoLanguage: '```\nplain\n```\n',
  codeWithBackticks: '````\n```\n````\n',
  rule: 'Above.\n\n---\n\nBelow.\n',
  // Column one is four wide because `Name` is: a column is as wide as its
  // widest cell, and the delimiter is the plain `:--` widened to match — never
  // the other way round, which is what `tableDefaultAlign` below pins from the
  // other side (cells of one character, a delimiter that keeps its three).
  table:
    '| Name | Size | Note  |\n| :--- | ---: | :---: |\n| One  |    1 | first |\n| Two  |   22 | next  |\n',
  tableDefaultAlign: '| A | B |\n| --- | --- |\n| 1 | 2 |\n',
  hardBreak: 'One line\\\nand the next.\n',
  escapes: 'A literal \\*star\\*, a \\[bracket\\] and a \\`tick\\`.\n',
  leadingHash: '\\# Not a heading.\n',
  everything:
    '# Guide\n\nAn *intro* paragraph with [a link](https://example.com).\n\n' +
    '## Steps\n\n1. First\n2. Second\n\n- [ ] Check this\n- [x] Checked\n\n' +
    '> A note.\n\n```sh\nnpm run build\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n---\n\nDone.\n',
}
