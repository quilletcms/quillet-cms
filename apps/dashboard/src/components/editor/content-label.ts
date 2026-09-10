import { EditorView } from '@codemirror/view'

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
 * CodeMirror's editable surface is a `contenteditable` several elements below
 * whatever the wrapper is given, so a label on the wrapper names the wrong
 * thing. This puts it on the element that actually has the textbox role.
 */
export const contentLabel = EditorView.contentAttributes.of({ 'aria-label': CONTENT_LABEL })
