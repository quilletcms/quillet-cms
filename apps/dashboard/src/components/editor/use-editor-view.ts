import type { Analysis, FieldSpec } from '@/lib/schema-form/simple-schema'
import { FIX_THE_JSON, useViewChoice, viewStorageKey, type View } from './use-view-choice'

/**
 * The two panels the Form/JSON tabs control.
 *
 * Fixed ids rather than generated ones because each tab's own id is derived
 * from them, and a tab that named a panel nobody could find would be a tablist
 * that says nothing to a screen reader.
 */
const PANELS: Record<View, string> = { form: 'document-form', json: 'document-json' }

interface Options {
  slug: string
  env: string
  /** The document's key: the choice is remembered per document. */
  key: string
  fields: FieldSpec[] | null
  /** Whether the text is JSON at all. */
  valid: boolean
  analysis: Analysis | null
}

export interface EditorView {
  view: View
  /** Somebody picking a view; remembered. */
  choose: (view: View) => void
  /** The screen taking somebody to a view for a reason of its own; forgotten. */
  show: (view: View) => void
  /** Why the form cannot be used, or `null` while it can. */
  unavailable: string | null
  panelIds: Record<View, string>
}

/**
 * Which of the two views a structured document is open in, and why the form
 * may not be one of them.
 *
 * Form for a document whose schema allows it, and the choice is remembered
 * per document — the JSON view is where somebody goes to do something the
 * form cannot, and having to go there again on every visit is the whole
 * difference between an escape hatch and a detour.
 */
export function useEditorView({ slug, env, key, fields, valid, analysis }: Options): EditorView {
  // A schema with no properties is simple and has no form worth opening in: a
  // Form tab showing nothing at all, with no sentence, is worse than the text.
  const {
    view: preferred,
    choose,
    show,
  } = useViewChoice(
    viewStorageKey(slug, env, key),
    fields === null || fields.length === 0 ? 'json' : 'form',
  )

  // Why the form cannot be used, in the order the person can act on: text that
  // is not JSON is theirs to fix, and a schema a form cannot draw is not.
  const unavailable = !valid ? FIX_THE_JSON : analysis?.simple === false ? analysis.reason : null

  return {
    view: unavailable === null ? preferred : 'json',
    choose,
    show,
    unavailable,
    panelIds: PANELS,
  }
}
