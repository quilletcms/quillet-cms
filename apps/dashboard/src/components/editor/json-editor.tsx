import { useEffect, useMemo } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { json } from '@codemirror/lang-json'
import { linter, type Diagnostic } from '@codemirror/lint'
import { contentLabel, readOnlyExtension } from './content-label'
import { EditorToolbar } from './editor-toolbar'
import { Button } from '@/components/ui/button'

/** What `JSON.parse` said, in a shape both the toolbar and the gutter can use. */
type Parsed = { ok: true; value: unknown } | { ok: false; message: string; pos: number }

/**
 * `JSON.parse` with its exception turned into an answer.
 *
 * The offset is dug out of the message because that is the only place V8 puts
 * it — there is no structured position on a `SyntaxError`. A message without
 * one (older shapes, and some engines) falls back to the start of the document,
 * which is where a reader has to begin looking anyway.
 */
function parse(text: string): Parsed {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (error) {
    const message = (error as Error).message
    const at = /position (\d+)/.exec(message)
    return { ok: false, message, pos: at ? Number(at[1]) : 0 }
  }
}

interface JsonEditorProps {
  value: string
  onChange: (value: string) => void
  /**
   * The parse, every time the text changes: `false` when it is not JSON, and
   * `true` with the value it parsed to when it is.
   *
   * The parsed value rides along on purpose. The editor has already done the
   * work, and a Save button that parsed the text a second time could — with a
   * `toJSON`, a duplicate key, a number that does not round-trip — send
   * something other than what was checked.
   */
  onValidity: (valid: boolean, parsed?: unknown) => void
  /**
   * Shown rather than edited: the default locale's document beside a
   * translation that does not exist yet (spec §4.9). The toolbar goes with it —
   * Pretty-print reformats text nobody here can change.
   */
  readOnly?: boolean
  /** What the surface is called; only worth overriding when it is read-only. */
  label?: string
}

/**
 * A structured document, edited as text (spec §9.2).
 *
 * As text rather than through a form generated from a shape, because the
 * project has no schema to generate one from: what a `json` document holds is
 * whatever the site that reads it expects. So the editor's job is to be honest
 * about the one rule it does know — that the bytes have to parse — and to say
 * where they stopped parsing.
 *
 * Both the message and the gutter marker come from the same `parse`, so the
 * sentence above the editor and the squiggle inside it can never disagree.
 */
export function JsonEditor({ value, onChange, onValidity, readOnly, label }: JsonEditorProps) {
  // Derived rather than held: whether the text is JSON is a fact about the
  // text, and state would be a second copy of it that can fall behind.
  const result = useMemo(() => parse(value), [value])
  const error = result.ok ? null : result.message

  // The one thing that is not derivable here, because it is not about this
  // component: the caller needs the verdict, and the value it parsed to.
  useEffect(() => {
    onValidity(result.ok, result.ok ? result.value : undefined)
  }, [result, onValidity])

  // Reads the editor's own document rather than closing over `value`, so the
  // extension is built once and never has to be rebuilt as the text changes.
  const jsonLinter = useMemo(
    () =>
      linter((view) => {
        const result = parse(view.state.doc.toString())
        if (result.ok) return []
        const at = Math.min(result.pos, view.state.doc.length)
        const diagnostic: Diagnostic = {
          from: at,
          to: at,
          severity: 'error',
          message: result.message,
        }
        return [diagnostic]
      }),
    [],
  )

  const extensions = useMemo(
    () => [json(), jsonLinter, contentLabel(label), ...(readOnly ? [readOnlyExtension] : [])],
    [jsonLinter, label, readOnly],
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {readOnly ? null : (
        <EditorToolbar
          message={
            error ? (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            ) : null
          }
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={error !== null}
            onClick={() => onChange(JSON.stringify(JSON.parse(value), null, 2))}
          >
            Pretty-print
          </Button>
        </EditorToolbar>
      )}

      <CodeMirror
        value={value}
        onChange={onChange}
        extensions={extensions}
        height="100%"
        className="min-h-0 flex-1 overflow-auto rounded-lg border text-sm"
      />
    </div>
  )
}
