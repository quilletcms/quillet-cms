import { useCallback, useEffect, useMemo, useRef, type ReactNode } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { json } from '@codemirror/lang-json'
import { forceLinting, linter, type Diagnostic } from '@codemirror/lint'
import { StateEffect, StateField } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { codeTheme } from './code-theme'
import { contentLabel, readOnlyExtension } from './content-label'
import { EditorToolbar } from './editor-toolbar'
import { Button } from '@/components/ui/button'
import { locate } from '@/lib/json-locate'
import { describeJsonError } from '@/lib/json-parse-error'
import { problemSegments, type Problem } from '@/lib/json-schema-problems'
import { useIsDark } from '@/lib/theme'

/** What the editor can be asked to do from outside it. */
export interface JsonEditorApi {
  /** Puts the cursor at an offset, focuses, and scrolls it into view. */
  focusAt: (from: number) => void
  /**
   * Replaces the selection — or writes at the cursor when there is none — and
   * puts focus back in the text.
   */
  insertText: (text: string) => void
  /**
   * The column the cursor sits at, so what is written can be indented to it.
   *
   * A one-line insert can ignore this; a pretty-printed object cannot, or it
   * lands ragged against the JSON around it.
   */
  columnAtCursor: () => number
}

/**
 * The problems handed in from outside, on their way into the editor's state.
 *
 * Through the editor's own state rather than a React ref, because the lint
 * source runs when CodeMirror decides it runs, not when React renders: a source
 * that read a ref would be reading whatever the last render left behind, and
 * the two clocks have no reason to agree. A state effect and a field are how
 * CodeMirror says "this is part of the document's state now", and the linter
 * reads them the same way it reads the text.
 */
const setProblems = StateEffect.define<Problem[]>()

/** Nothing to mark. A constant, so a re-render is not a new empty array. */
const NO_PROBLEMS: Problem[] = []

const problemsField = StateField.define<Problem[]>({
  create: () => NO_PROBLEMS,
  update(problems, transaction) {
    for (const effect of transaction.effects) if (effect.is(setProblems)) return effect.value
    return problems
  },
})

/**
 * Hands a list of problems to an editor, unless it is already holding it.
 *
 * Two places have to do this — the effect for a list that changed, and the
 * creation callback for the list an editor was born with — and which of them
 * runs first is `@uiw/react-codemirror`'s business rather than ours. Comparing
 * against what the state already holds makes calling both exactly as good as
 * calling either, and a second transaction is not free: it is a step in the
 * undo history somebody would have to press Ctrl+Z through.
 */
function carry(view: EditorView, problems: Problem[]): void {
  if (view.state.field(problemsField, false) === problems) return
  view.dispatch({ effects: setProblems.of(problems) })
  // Now rather than after the linter's idle delay: the problems are already
  // known, and the wait would only be a second in which the editor disagrees
  // with the list under it.
  forceLinting(view)
}

/**
 * The schema's verdict as markers in the text.
 *
 * A second lint source rather than one that does both jobs: the parse marker is
 * about the text and has to survive a schema that is still loading, and the
 * lint state is the union of every source's answer.
 *
 * Built once, at the module level, because it closes over nothing a component
 * owns — the problems come out of the state above, and where a path *is* in the
 * text is a question about the text.
 *
 * `needsRefresh` is what makes a list that arrives without a keystroke — a save
 * refused, a schema that finished loading — reach the gutter at all: the linter
 * otherwise only re-runs its sources when the document changes.
 */
const schemaLinter = linter(
  (view) => {
    const text = view.state.doc.toString()
    const end = view.state.doc.length
    const clamp = (at: number) => Math.max(0, Math.min(at, end))
    return (
      view.state.field(problemsField, false)?.map((problem): Diagnostic => {
        // Nothing found — a path the text does not have at all — starts the
        // document, which is where a reader has to begin looking anyway.
        const range = locate(text, problemSegments(problem.path)) ?? { from: 0, to: 0 }
        return {
          from: clamp(range.from),
          to: clamp(range.to),
          severity: 'error',
          message: problem.message,
          source: 'schema',
        }
      }) ?? []
    )
  },
  {
    needsRefresh: (update) =>
      update.transactions.some((tr) => tr.effects.some((effect) => effect.is(setProblems))),
  },
)

/** What `JSON.parse` said, in a shape both the toolbar and the gutter can use. */
type Parsed = { ok: true; value: unknown } | { ok: false; message: string; pos: number }

/**
 * `JSON.parse` with its exception turned into an answer.
 *
 * The sentence and the offset both come from `describeJsonError`, so the
 * marker in the gutter and the line above the editor can never say two
 * different things — and neither of them is the engine's own `SyntaxError`,
 * which was written for a developer reading a stack trace.
 */
function parse(text: string): Parsed {
  try {
    return { ok: true, value: JSON.parse(text) }
  } catch (thrown) {
    // The exception is handed on so the text is not parsed a second time. The
    // fallback cannot happen — the same text just refused to parse — but the
    // type has to say something, and "not JSON, at the start" is the truth.
    const error = describeJsonError(text, thrown) ?? { message: 'This is not valid JSON.', pos: 0 }
    return { ok: false, ...error }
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
  /**
   * What is wrong with the body according to its schema — marked in the gutter
   * and under the text, beside the parse errors this editor finds itself.
   *
   * Advisory and never a verdict: they come from a schema the person editing
   * did not write, and the server is the one that decides what it will take.
   */
  diagnostics?: Problem[]
  /**
   * Handed the editor's remote control once there is an editor, and `null` on
   * the way out. The problem list uses it to go to a marker.
   *
   * A callback rather than a ref because this component is loaded lazily and
   * reached through `DocumentBody`; a callback is one prop passed on, where a
   * ref would have to be forwarded through it.
   */
  onReady?: (api: JsonEditorApi | null) => void
  /**
   * Buttons for the toolbar, after Pretty-print — today, "Insert file…"
   * (spec §9.6).
   *
   * A slot rather than a prop per tool, because what belongs there is the
   * *document's* business and not the editor's: which documents may hold a
   * `$asset` is a rule about keys and types, and an editor that knew it would
   * be the second place that rule lives. Drawn only where the toolbar is, so a
   * read-only body offers nothing that would edit it.
   */
  tools?: ReactNode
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
export function JsonEditor({
  value,
  onChange,
  onValidity,
  readOnly,
  label,
  diagnostics = NO_PROBLEMS,
  onReady,
  tools,
}: JsonEditorProps) {
  const viewRef = useRef<EditorView | null>(null)
  const isDark = useIsDark()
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

  // A list that changed while the editor was already on screen: a save
  // refused, a schema that finished loading, a keystroke that fixed a field.
  useEffect(() => {
    const view = viewRef.current
    if (view) carry(view, diagnostics)
  }, [diagnostics])

  const focusAt = useCallback((from: number) => {
    const view = viewRef.current
    if (!view) return
    const at = Math.max(0, Math.min(from, view.state.doc.length))
    view.focus()
    view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
  }, [])

  const insertText = useCallback((text: string) => {
    const view = viewRef.current
    if (!view) return
    // Over the selection, or at the cursor when there is none — the edit a
    // paste makes, which is also what makes it one step of the undo history
    // rather than a delete and an insert somebody has to press Ctrl+Z through
    // twice.
    view.dispatch(view.state.replaceSelection(text))
    // The person was typing when they went to the picker, and this is where
    // they were: a dialog that handed focus back to the button beside the text
    // would cost them their place.
    view.focus()
  }, [])

  const columnAtCursor = useCallback(() => {
    const view = viewRef.current
    if (!view) return 0
    const head = view.state.selection.main.head
    return head - view.state.doc.lineAt(head).from
  }, [])

  const api = useMemo(
    () => ({ focusAt, insertText, columnAtCursor }),
    [focusAt, insertText, columnAtCursor],
  )

  useEffect(() => {
    onReady?.(api)
    return () => onReady?.(null)
  }, [onReady, api])

  const extensions = useMemo(
    () => [
      json(),
      codeTheme(isDark),
      jsonLinter,
      problemsField,
      schemaLinter,
      contentLabel(label),
      // Wrapped rather than scrolled sideways. `.cm-scroller` is
      // `overflow-x: auto` with `tabindex="-1"`, so any document whose longest
      // line is wider than the pane is a live axe `scrollable-region-focusable`
      // violation — a region somebody can scroll with a pointer and cannot
      // reach with a keyboard. "Insert file…" guarantees such a line, because
      // an asset pointer is 26 characters of id inside an object on one line,
      // and at 1024 the pane is narrow enough that it always overflows.
      //
      // Wrapping rather than `tabindex="0"` on the scroller: it removes the
      // horizontal scroll instead of making it reachable, it makes an inserted
      // pointer readable without scrolling at all, and it adds no second tab
      // stop beside the `contenteditable` that is already one.
      EditorView.lineWrapping,
      ...(readOnly ? [readOnlyExtension] : []),
    ],
    [isDark, jsonLinter, label, readOnly],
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
          {tools}
        </EditorToolbar>
      )}

      <CodeMirror
        value={value}
        onChange={onChange}
        // The other half of `carry`: on mount the effect above finds no view
        // to dispatch to — `@uiw/react-codemirror` builds it from a container
        // it only learns about in a second render, which is after this
        // component's first effect — so the list a document *opens* with
        // arrives here instead. Neither path can repeat the other's work.
        onCreateEditor={(view) => {
          viewRef.current = view
          carry(view, diagnostics)
        }}
        // `none`, so the package's own light theme is never installed: it
        // paints a white surface under text that takes the page's colour,
        // which in the dark theme is white on white — a JSON document with no
        // braces, brackets, commas or colons visible in it. `codeTheme`
        // supplies the surface and the syntax colours together.
        theme="none"
        extensions={extensions}
        height="100%"
        className="min-h-0 flex-1 overflow-auto rounded-lg border text-sm"
      />
    </div>
  )
}
