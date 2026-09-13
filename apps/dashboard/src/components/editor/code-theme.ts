import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { EditorView } from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { Extension } from '@codemirror/state'

/**
 * What the code editors look like, in the dashboard's own colours.
 *
 * There has to be one, because the packaged alternative is a bug. Left to
 * itself `@uiw/react-codemirror` installs its `theme="light"` — a white surface
 * and nothing else — and CodeMirror's `defaultHighlightStyle` gives a brace, a
 * bracket, a comma and a colon no colour at all, so they inherit the *page's*
 * text colour. With a light page that is near-black on white and reads
 * perfectly; with a dark page it is near-white on the editor's own white, and a
 * JSON document loses every piece of punctuation in it.
 *
 * Inheriting half a theme is the whole fault, so this supplies both halves: the
 * surface below and the colours on top, out of the same `styles.css` tokens the
 * rest of the dashboard is drawn with. Which means there is no light copy and
 * no dark copy of any of it — `--background` and `--code-string` already invert
 * with `.dark`, so the editor follows a theme change with no re-render at all.
 *
 * `isDark` is the one thing a variable cannot carry, and it is not about our
 * colours: it is `EditorView.darkTheme`, the flag CodeMirror's *own* base
 * themes branch on. `@codemirror/lint` writes its tooltip against it, and a
 * light tooltip over a dark dashboard is this same bug in a smaller box.
 */
export function codeTheme(isDark: boolean): Extension {
  return [surface, EditorView.darkTheme.of(isDark), syntaxHighlighting(highlight)]
}

/** `--foreground` at a given strength, for a tint that inverts on its own. */
const tint = (percent: number) => `color-mix(in oklab, var(--foreground) ${percent}%, transparent)`

/**
 * The box: the surface, the gutter, the cursor, the selection and the tooltips.
 *
 * No `dark` flag of its own — every value here is a variable that already knows
 * which theme it is in, so one spec is correct in both and there is no second
 * one to keep in step.
 */
const surface = EditorView.theme({
  '&': {
    backgroundColor: 'var(--background)',
    color: 'var(--foreground)',
  },
  // The ring belongs to the bordered wrapper each surface draws around this,
  // which is where every other field in the dashboard wears its focus.
  '&.cm-focused': { outline: 'none' },
  '.cm-content': { caretColor: 'var(--foreground)' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--foreground)' },
  '.cm-gutters': {
    backgroundColor: 'var(--muted)',
    color: 'var(--on-muted)',
    borderRight: '1px solid var(--border)',
  },
  '.cm-activeLine': { backgroundColor: tint(5) },
  '.cm-activeLineGutter': { backgroundColor: tint(8), color: 'var(--foreground)' },
  '.cm-foldPlaceholder': {
    backgroundColor: 'var(--muted)',
    color: 'var(--on-muted)',
    border: '1px solid var(--border)',
  },
  // Both states, because CodeMirror draws the selection itself: the focused
  // rule is more specific than the resting one and would otherwise keep the
  // base theme's blue.
  '.cm-selectionBackground, ::selection': { backgroundColor: tint(18) },
  '&.cm-focused .cm-selectionBackground': { backgroundColor: tint(24) },
  // A bracket's partner, which is the one piece of punctuation worth more than
  // full contrast: a tint behind it rather than a colour on it, so the shape of
  // the document does not change as the cursor moves through it.
  '.cm-matchingBracket, &.cm-focused .cm-matchingBracket': {
    backgroundColor: tint(14),
    outline: 'none',
  },
  '.cm-nonmatchingBracket, &.cm-focused .cm-nonmatchingBracket': {
    backgroundColor: 'color-mix(in oklab, var(--destructive) 25%, transparent)',
  },
  // Where a lint message is read, and where autocomplete would be.
  '.cm-tooltip': {
    backgroundColor: 'var(--popover)',
    color: 'var(--popover-foreground)',
    border: '1px solid var(--border)',
    borderRadius: 'var(--radius-md)',
  },
  '.cm-tooltip .cm-tooltip-arrow:before': { borderTopColor: 'var(--border)' },
  '.cm-tooltip .cm-tooltip-arrow:after': { borderTopColor: 'var(--popover)' },
  '.cm-panels': { backgroundColor: 'var(--card)', color: 'var(--card-foreground)' },
})

/**
 * The colours on top, one per kind of thing rather than one per language.
 *
 * Lezer's tags are shared across every grammar the dashboard loads — JSON,
 * Markdown, and the seven languages a code field offers — so naming them here
 * colours all of them at once, and a language added later arrives already
 * styled.
 *
 * Punctuation is deliberately absent. `brace`, `squareBracket`, `separator`
 * and friends keep `--foreground`, which is the most legible colour in the
 * box: they are the document's shape rather than one of its values, and the
 * bug this file exists to fix was precisely them being hard to see.
 */
const highlight = HighlightStyle.define([
  { tag: [tags.string, tags.special(tags.string), tags.regexp], color: 'var(--code-string)' },
  { tag: [tags.number, tags.integer, tags.float, tags.unit], color: 'var(--code-number)' },
  {
    tag: [tags.keyword, tags.bool, tags.null, tags.atom, tags.self, tags.modifier],
    color: 'var(--code-keyword)',
  },
  {
    tag: [tags.propertyName, tags.attributeName, tags.labelName],
    color: 'var(--code-property)',
  },
  {
    tag: [tags.typeName, tags.className, tags.tagName, tags.namespace, tags.annotation],
    color: 'var(--code-type)',
  },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.meta],
    color: 'var(--code-comment)',
  },
  // Definitions and calls read as names rather than as keywords: bold carries
  // the distinction where a second colour would only add noise.
  {
    tag: [tags.definition(tags.variableName), tags.function(tags.variableName)],
    fontWeight: '600',
  },
  { tag: tags.operator, color: 'var(--code-keyword)' },
  // Markdown, which is the one grammar whose tags are about shape rather than
  // syntax — and the one a person is most likely to be *reading* here.
  { tag: tags.heading, fontWeight: '700', color: 'var(--foreground)' },
  { tag: tags.emphasis, fontStyle: 'italic' },
  { tag: tags.strong, fontWeight: '700' },
  { tag: tags.strikethrough, textDecoration: 'line-through' },
  { tag: [tags.link, tags.url], color: 'var(--code-property)', textDecoration: 'underline' },
  { tag: tags.monospace, color: 'var(--code-string)' },
  { tag: tags.invalid, color: 'var(--destructive)' },
])
