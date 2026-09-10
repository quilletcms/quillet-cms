import { CONTENT_LABEL } from './content-label'
import { Textarea } from '@/components/ui/textarea'

/**
 * A plain-text document (spec §9.2).
 *
 * A `Textarea` rather than CodeMirror: there is no language to highlight and no
 * structure to lint, so an editor would add a scroll container, a gutter and a
 * set of keybindings in exchange for nothing. Monospaced, because plain text is
 * usually plain for a reason — a redirect list, a robots file — and columns
 * that line up are part of reading it.
 */
export function TextEditor({
  value,
  onChange,
  readOnly,
  label = CONTENT_LABEL,
}: {
  value: string
  onChange: (value: string) => void
  /** Shown rather than edited — the default locale beside an untranslated one. */
  readOnly?: boolean
  /** What the surface is called; only worth overriding when it is read-only. */
  label?: string
}) {
  return (
    <Textarea
      aria-label={label}
      readOnly={readOnly}
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="min-h-0 flex-1 resize-none font-mono text-sm"
    />
  )
}
