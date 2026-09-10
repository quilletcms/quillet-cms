import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { Extension } from '@codemirror/state'

/**
 * What the editing surface is called, for anyone who cannot see that it is the
 * document (spec §9.4).
 *
 * One name across all three editors on purpose: which of them is on screen is a
 * consequence of the document's type, not something the person chose, so the
 * control they are typing into should not change its name underneath them.
 */
export const CONTENT_LABEL = 'Document content'

/**
 * What a copy of another locale's document is called when it is only there to
 * be read from — the not-yet-translated screen (spec §4.9).
 *
 * A different name because it is a different thing: a textbox called "Document
 * content" that refuses every keystroke is a bug as far as anybody who cannot
 * see it is concerned.
 */
export const readOnlyLabel = (locale: string) => `${locale} content, read-only`

/**
 * Cached per name so an editor that re-renders is never reconfigured: a fresh
 * extension object each render would make CodeMirror rebuild its state.
 */
const labels = new Map<string, Extension>()

/**
 * CodeMirror's editable surface is a `contenteditable` several elements below
 * whatever the wrapper is given, so a label on the wrapper names the wrong
 * thing. This puts it on the element that actually has the textbox role.
 */
export function contentLabel(label: string = CONTENT_LABEL): Extension {
  const existing = labels.get(label)
  if (existing) return existing
  const extension = EditorView.contentAttributes.of({ 'aria-label': label })
  labels.set(label, extension)
  return extension
}

/**
 * A document that can be read and not written.
 *
 * Both halves are needed and neither is enough: `EditorState.readOnly` is what
 * refuses a transaction from a keystroke or a paste, and `EditorView.editable`
 * is what takes the `contenteditable` away — so assistive technology announces
 * a read-only region rather than offering a text field that silently swallows
 * everything typed into it.
 */
export const readOnlyExtension: Extension = [
  EditorState.readOnly.of(true),
  EditorView.editable.of(false),
]
