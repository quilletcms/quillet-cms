import { lazy, Suspense } from 'react'
import { LoadingState } from '@/components/states/loading-state'
import type { FieldWiring } from '@/components/form/field'

/**
 * A string a schema asked to be written as rich text (§8.2).
 *
 * Behind `React.lazy` for the same reason `markdown-field.tsx` is: TipTap
 * carries ProseMirror, which is larger than the rest of the dashboard, and most
 * components never mention the widget. The lint guard makes a static import
 * anywhere but the surface itself an error rather than a note, so the boundary
 * is one file and this is the only door to it.
 */
const TipTapSurface = lazy(async () => ({
  default: (await import('./tiptap-surface')).TipTapSurface,
}))

interface RichTextFieldProps {
  value: unknown
  onChange: (next: unknown) => void
  /** What the field is called; the editing surface answers to it too. */
  label: string
  required: boolean
  wiring: FieldWiring
}

export function RichTextField({ value, onChange, label, required, wiring }: RichTextFieldProps) {
  return (
    <Suspense fallback={<LoadingState label="Loading the editor" rows={3} />}>
      <TipTapSurface
        value={value}
        onChange={onChange}
        label={label}
        required={required}
        wiring={wiring}
      />
    </Suspense>
  )
}
