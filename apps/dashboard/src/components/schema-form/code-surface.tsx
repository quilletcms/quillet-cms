import CodeMirror from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import { codeTheme } from '@/components/editor/code-theme'
import { contentLabel } from '@/components/editor/content-label'
import { useIsDark } from '@/lib/theme'
import type { Extension } from '@codemirror/state'
import type { FieldWiring } from '@/components/form/field'

interface CodeSurfaceProps {
  value: string
  onChange: (next: string) => void
  label: string
  required: boolean
  wiring: FieldWiring
  /** The grammar for this field's language, or `null` for an unhighlighted one. */
  grammar: Extension | null
}

/**
 * A code field's editing surface: CodeMirror, and whichever grammar arrived.
 *
 * The same editor the JSON and Markdown views are written in, so a person
 * editing a code field is in the editor they already know — and the wiring goes
 * onto the `contenteditable` that actually has the textbox role rather than
 * onto a wrapper, which is the one thing every field in this form has in
 * common.
 */
export function CodeSurface({
  value,
  onChange,
  label,
  required,
  wiring,
  grammar,
}: CodeSurfaceProps) {
  const isDark = useIsDark()
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      // `none`, so the package's own light theme is never installed: it paints
      // a white surface under text that takes the page's colour, which in the
      // dark theme is white on white. `codeTheme` supplies both halves.
      theme="none"
      extensions={[
        ...(grammar === null ? [] : [grammar]),
        codeTheme(isDark),
        contentLabel(label),
        EditorView.contentAttributes.of({
          id: wiring.id,
          ...(wiring['aria-describedby'] === undefined
            ? {}
            : { 'aria-describedby': wiring['aria-describedby'] }),
          ...(wiring['aria-invalid'] === undefined ? {} : { 'aria-invalid': 'true' }),
          ...(required ? { 'aria-required': 'true' } : {}),
        }),
        EditorView.lineWrapping,
      ]}
      basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: false }}
      // A floor rather than a height: a one-line box is what a code field with
      // one line in it would otherwise be, which is a place nobody can write
      // eight lines of YAML in — and a fixed height would push every field
      // below it down the page for a value that is two words long.
      className="min-h-32 overflow-auto rounded-lg border text-sm [&_.cm-editor]:min-h-32"
    />
  )
}
