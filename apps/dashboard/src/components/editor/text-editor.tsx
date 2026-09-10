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
}: {
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Textarea
      aria-label={CONTENT_LABEL}
      spellCheck={false}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="min-h-0 flex-1 resize-none font-mono text-sm"
    />
  )
}
