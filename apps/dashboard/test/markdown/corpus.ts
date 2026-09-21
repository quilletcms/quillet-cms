import { WOULD_CHANGE } from '@/lib/markdown/representable'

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
  // Whitespace inside a fence is content, not formatting: it survives.
  codeTrailingSpace: '```\nkeep   \n```\n',
  codeEmpty: '```\n```\n',
  // A code span whose content starts and ends in a space carries one pad space
  // either side, which is the spelling that survives its own round trip.
  codeSpanSpaces: '`  x  `\n',
  rule: 'Above.\n\n---\n\nBelow.\n',
  // Column one is four wide because `Name` is: a column is as wide as its
  // widest cell, and the delimiter is the plain `:--` widened to match — never
  // the other way round, which is what `tableDefaultAlign` below pins from the
  // other side (cells of one character, a delimiter that keeps its three).
  table:
    '| Name | Size | Note  |\n| :--- | ---: | :---: |\n| One  |    1 | first |\n| Two  |   22 | next  |\n',
  tableDefaultAlign: '| A | B |\n| --- | --- |\n| 1 | 2 |\n',
  looseBullets: '- One\n\n- Two\n',
  looseOrdered: '1. One\n\n2. Two\n',
  looseQuoted: '> - One\n>\n> - Two\n',
  // Ten items, so the markers are right-aligned to the widest and the
  // continuation indent grows with them.
  orderedTen:
    ' 1. One\n 2. Two\n 3. Three\n 4. Four\n 5. Five\n' +
    ' 6. Six\n 7. Seven\n 8. Eight\n 9. Nine\n10. Ten\n',
  hardBreak: 'One line\\\nand the next.\n',
  escapes: 'A literal \\*star\\*, a \\[bracket\\] and a \\`tick\\`.\n',
  // A tilde the parser never reads as a delimiter: inside a link destination,
  // inside a code span, doubled intraword, or already spelled out by the writer.
  tildeInHref: '[a](https://e.com/~bob/~alice)\n',
  tildeInHrefAdjacent: '[a](https://e.com/~bob~alice)\n',
  tildeInCodeSpan: 'Type `~x~` please.\n',
  tildeIntraword: 'x~~y~~z\n',
  tildeAfterStrike: '~~x~~\\~y\n',
  // An item that opens with a nested list has no paragraph of its own, and the
  // one ProseMirror fills in is not written.
  nestedFirst: '- - a\n- b\n',
  nestedFirstOrdered: '1. - a\n2. b\n',
  nestedOnly: '- - a\n',
  leadingHash: '\\# Not a heading.\n',
  everything:
    '# Guide\n\nAn *intro* paragraph with [a link](https://example.com).\n\n' +
    '## Steps\n\n1. First\n2. Second\n\n- [ ] Check this\n- [x] Checked\n\n' +
    '> A note.\n\n```sh\nnpm run build\n```\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n---\n\nDone.\n',
}

/**
 * Markdown the serialiser does *not* write, kept for the questions byte
 * equality cannot answer: does it settle in one pass, and does it still render
 * the same thing?
 */
export const ADVERSARIAL: Record<string, string> = {
  starBullets: '* One\n* Two\n\n_italic_\n',
  plusBullets: '+ One\n+ Two\n',
  parenOrdered: '1) One\n2) Two\n',
  setext: 'Setext\n======\n',
  indented: '  - indented item\n',
  unpaddedTable: 'A | B\n--- | ---\n1 | 2\n',
  extraBoxSpace: '- [ ]  Extra space after the box\n',
  tildeFence: '~~~js\nconst a = 1\n~~~\n',
  trailingSpaceBreak: 'Trailing spaces  \nhard break\n',
  softWrap: 'One sentence\nwrapped over two lines.\n',
  paddedCodeSpan: '` x `\n',
  blankFence: '```\n\n```\n',
  looseNested: '- One\n\n  - One a\n\n- Two\n',
  // Prose with tildes in it: nothing pairs, so nothing is markup — the
  // serialiser escapes them all the same, which is a spelling change and not a
  // change to the page.
  homeDirectories: 'Look in ~/dir and ~/other today.\n',
  approximations: 'It costs approx ~5 and ~10 dollars.\n',
  tildeSpaced: '~ x ~\n',
  tildeLoose: 'a ~ b ~ c\n',
  tildeInsideStrike: '~~a~ b~~\n',
  tildeAlone: 'Use ~ alone.\n',
  // One tilde that can only close and one that can only open, in that order:
  // they never meet, on a line or over a soft wrap.
  tildeUnpaired: 'A file~ and ~another\n',
  tildeOverWrap: 'end~\n~start\n',
  // remark-gfm parses a cell on its own, so a pair split over two of them is
  // not a pair at all.
  tildeSplitCells: '| A | B |\n| --- | --- |\n| ~x | y~ |\n',
  tildeWriterEscaped: 'a \\~x~ b\n',
  // Two items are two stretches of text: the tildes in them never meet.
  tildeSeparateItems: '- a ~b\n- c~ d\n',
  // A tilde run the writer spelled out, and two tildes a block boundary keeps
  // apart — a heading from the paragraph under it, a paragraph from the quote
  // under it. Every one of these was refused by the shapes this check used to
  // guess with, and every one of them renders the same after the round trip.
  tildeEscapedRun: 'a \\~~~b\n',
  tildeAcrossHeading: '# ~x\ny~\n',
  tildeAcrossQuote: 'a ~b\n> c~ d\n',
  // A `~~~` fence four spaces into a nested item is a fence, and four spaces
  // under a paragraph is an indented code block: neither is a run of tildes.
  tildeFenceInNestedItem: '- a\n  - b\n\n    ~~~js\n    const a = 1\n    ~~~\n',
  tildeFenceIndentedCode: 'Text.\n\n    ~~~\n    x\n    ~~~\n',
  // Four spaces under a blank line is a code block, and nothing inside one is
  // markup: a shell line full of `$VAR` is not arithmetic, and a `[^1]` in a
  // snippet is not a footnote. Both come back out as a fence, which is a
  // spelling change and not a change to the page.
  indentedShell: 'Run it:\n\n    export A=$X B=$Y\n',
  indentedFootnoteLike: 'Look:\n\n    x[^1]y\n',
  // Two indented lines and a blank one between them are one block, which is
  // what keeps the second from being read as prose.
  indentedAcrossBlank: 'Run it:\n\n    export A=$X\n\n    echo $A\n',
  // A paragraph opening with a code span wide enough to look like a fence,
  // beside a fence whose whitespace is content and a list item with none.
  wideSpanBesideFence: '```a``b```\n\n```\nq   \n```\n\n- x\n-\n- y\n',
  quotedTildeFence: '> ~~~\n> $x = 1$\n> ~~~\n',
  quotedOpenFence: '> ```\n> $x = 1$\n',
  quotedCommentFence: '> ~~~\n> <!-- n -->\n> ~~~\n',
}

/**
 * Documents the editor declines, and the word its notice uses.
 *
 * Declined because the round trip would change the page — which for the tilde
 * shapes is not a claim about tildes but the answer the check actually got:
 * it rendered both and they differed. There is no node for half a task list or
 * for a numbered list of checkboxes either, and those two name themselves.
 */
export const REFUSED: Record<string, { markdown: string; what: string }> = {
  mixedTasks: { markdown: '- [ ] a\n- b\n', what: 'a list that mixes tasks and plain items' },
  numberedTasks: { markdown: '1. [ ] a\n2. [x] b\n', what: 'a numbered task list' },
  tildePair: { markdown: '~x~\n', what: WOULD_CHANGE },
  tildePhrase: { markdown: 'a ~b c~ d\n', what: WOULD_CHANGE },
  tildeSentence: { markdown: 'A ~struck~ word.\n', what: WOULD_CHANGE },
  tildeMixedRuns: { markdown: '~a~ and ~~b~~ together\n', what: WOULD_CHANGE },
  tildeCell: {
    markdown: '| A |\n| --- |\n| ~x~ |\n',
    what: WOULD_CHANGE,
  },
  // A pair crosses a soft line break: the paragraph is one stretch of text to
  // GFM, whichever block it sits in.
  tildeWrapped: { markdown: '~b\nc~\n', what: WOULD_CHANGE },
  tildeWrappedPhrase: { markdown: 'a ~b\nc~ d\n', what: WOULD_CHANGE },
  tildeWrappedQuote: { markdown: '> a ~b\n> c~ d\n', what: WOULD_CHANGE },
  tildeWrappedItem: { markdown: '- a ~b\n  c~ d\n', what: WOULD_CHANGE },
  // Both ends sit against a word, which is all GFM's flanking rule asks of
  // them — a file path and an approximation struck through by accident.
  tildePaths: { markdown: 'path~1 and path~2\n', what: WOULD_CHANGE },
  tildeApproximations: { markdown: 'approx~5 to~10\n', what: WOULD_CHANGE },
  tildeIntrawordPair: { markdown: 'a~b c~d\n', what: WOULD_CHANGE },
  // The backslash escapes the backslash, so the tilde behind it is live.
  tildeAfterEscapedSlash: { markdown: 'a \\\\~x~ b\n', what: WOULD_CHANGE },
  // A run of three or more is text to GFM and half a strike to markdown-it, so
  // the round trip puts a `<del>` on a page that never had one.
  tildeRunAfterPair: { markdown: '~~a~~~\n', what: WOULD_CHANGE },
  tildeRunBeforeWord: { markdown: '~~a~~~a\n', what: WOULD_CHANGE },
  tildeRunAfterWord: { markdown: 'a~~a~~~\n', what: WOULD_CHANGE },
  tildeRunClosing: { markdown: '~~aa~~~\n', what: WOULD_CHANGE },
  tildeRunOfFour: { markdown: '~~a~~~~\n', what: WOULD_CHANGE },
  tildeRunOpening: { markdown: 'a~~~a~~\n', what: WOULD_CHANGE },
}

/**
 * Documents the editor declines although the page survives the round trip.
 *
 * `listItem` is `paragraph block*`, so an item opening with anything else gains
 * a paragraph nobody typed. The serialiser declines to write that paragraph, so
 * the bytes come back — but the editor would show it and one keystroke would
 * make it real, which is why these are declined rather than opened.
 */
export const REARRANGED: Record<string, { markdown: string; what: string }> = {
  itemOpeningFence: {
    markdown: '- ```\n  x\n  ```\n- b\n',
    what: 'a list item that starts with a code block or quote',
  },
  itemOpeningQuote: {
    markdown: '- > q\n- b\n',
    what: 'a list item that starts with a code block or quote',
  },
  itemOpeningHeading: {
    markdown: '- # h\n- b\n',
    what: 'a list item that starts with a code block or quote',
  },
  itemOpeningTable: {
    markdown: '- | a |\n  | - |\n  | 1 |\n- b\n',
    what: 'a list item that starts with a code block or quote',
  },
}
