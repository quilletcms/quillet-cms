import { lazy, Suspense } from 'react'
import { LoadingState } from '@/components/states/loading-state'
import type { FieldWiring } from '@/components/form/field'

/**
 * The Markdown editor, fetched only for a document that has a field asking for
 * one — the same bargain `document-body.tsx` makes, for the same reason: the
 * Markdown grammar and the renderer together are larger than the rest of the
 * dashboard, and most schemas never mention the widget.
 */
const MarkdownEditor = lazy(async () => ({
  default: (await import('@/components/editor/markdown-editor')).MarkdownEditor,
}))

/**
 * Tall enough to write a paragraph in beside its preview, and bounded: the
 * editor fills its container, and a container that grew with the text would
 * push every field below it down the page as somebody typed.
 */
const HEIGHT = 'h-72'

interface MarkdownFieldProps {
  value: unknown
  onChange: (next: unknown) => void
  /** What the field is called; the editing surface answers to it too. */
  label: string
  required: boolean
  wiring: FieldWiring
}

/** A string property a schema asked to be written as Markdown (`x-quillet`). */
export function MarkdownField({ value, onChange, label, required, wiring }: MarkdownFieldProps) {
  return (
    <div className={`flex ${HEIGHT} min-h-0 flex-col`}>
      <Suspense fallback={<LoadingState label="Loading the editor" rows={3} />}>
        <MarkdownEditor
          value={typeof value === 'string' ? value : ''}
          // An emptied editor is a property the document does not have, the
          // same as an emptied box: `""` would be a field somebody filled in
          // with nothing.
          onChange={(next) => onChange(next === '' ? undefined : next)}
          label={label}
          contentAttributes={{
            id: wiring.id,
            ...(wiring['aria-describedby'] === undefined
              ? {}
              : { 'aria-describedby': wiring['aria-describedby'] }),
            ...(wiring['aria-invalid'] === undefined ? {} : { 'aria-invalid': 'true' }),
            ...(required ? { 'aria-required': 'true' } : {}),
          }}
        />
      </Suspense>
    </div>
  )
}
