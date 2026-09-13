import { useCallback, useMemo, useRef, useState } from 'react'
import { DocumentBody } from '@/components/editor/document-body'
import { FieldDescription, FieldLabel } from '@/components/ui/field'
import { locate } from '@/lib/json-locate'
import { problemSegments, type Problem } from '@/lib/json-schema-problems'
import { useLazyModule } from '@/lib/use-lazy-module'
import type { JsonEditorApi } from '@/components/editor/json-editor'

/**
 * The meta-schema and the validator it runs on, fetched when this tab opens:
 * together they are the weight of the library page several times over, and the
 * builder never needs them.
 */
const loadMeta = () => import('@/lib/meta-schema')

/**
 * The one place the word "schema" is allowed on screen, and the sentence under
 * the editor is the other: everywhere else this thing is a component, and the
 * two places it is not are the two where somebody is looking at the wire format
 * itself.
 */
const EXPLANATION =
  "This is the component's JSON Schema, which is what the API stores and the CLI pulls."

interface JsonTabProps {
  value: string
  onChange: (next: string) => void
  /** What the server said about the body, keyed without the `content.` prefix. */
  refused: Problem[]
}

/**
 * The component as the document the API stores (§3.1).
 *
 * Live meta-validation, marked in the text *and* listed under it — the editor
 * is a few hundred pixels tall and the paths are dotted, so a list on its own
 * leaves somebody hunting for `properties.a.type` by eye in text they are
 * halfway through typing. The server has the final word and Save stays
 * available (ruling R10): the meta-schema is advice, and a component with a
 * keyword the browser's validator has an opinion about is not a component the
 * API necessarily refuses.
 */
export function JsonTab({ value, onChange, refused }: JsonTabProps) {
  const meta = useLazyModule(loadMeta)
  const [parsed, setParsed] = useState<{ valid: boolean; value: unknown }>({
    valid: false,
    value: undefined,
  })
  const editor = useRef<JsonEditorApi | null>(null)

  // Stable, and it has to be: the editor reports the parse from an effect keyed
  // on the callback it was given, so a fresh closure every render would be a
  // fresh effect every render — and this one sets state, which renders again.
  const onValidity = useCallback(
    (valid: boolean, value?: unknown) => setParsed({ valid, value }),
    [],
  )
  const onEditorReady = useCallback((api: JsonEditorApi | null) => {
    editor.current = api
  }, [])

  const problems = useMemo(
    () => (parsed.valid ? [...(meta?.metaProblems(parsed.value) ?? []), ...refused] : refused),
    [meta, parsed, refused],
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      {/* Label, help, control, problems — the same order a `Field` lays out,
          done by hand because the control is an editor rather than an input and
          has no id to point a label at. Its own `aria-label` names it. */}
      <FieldLabel asChild>
        <p>Component</p>
      </FieldLabel>
      {/* "As you type" only once that is true: until the meta-schema has
          arrived — and for good if its chunk failed to load — nothing here
          checks anything, and the sentence must not claim otherwise. */}
      <FieldDescription>
        {EXPLANATION}{' '}
        {meta === null
          ? 'The server has the final word.'
          : 'Checked against the specification as you type; the server has the final word.'}
      </FieldDescription>
      <div className="min-h-64 flex-1">
        <DocumentBody
          type="json"
          value={value}
          label="Component"
          onChange={onChange}
          onValidity={onValidity}
          diagnostics={problems}
          onEditorReady={onEditorReady}
        />
      </div>
      {problems.length > 0 ? (
        <ProblemList
          problems={problems}
          onSelect={(problem) => {
            // The same walk the markers were placed by, over the same text — so
            // the row and the marker can never send somebody to two different
            // places.
            const range = locate(value, problemSegments(problem.path))
            editor.current?.focusAt(range?.from ?? 0)
          }}
        />
      ) : null}
    </div>
  )
}

/**
 * Everything wrong with the body, in one list under it.
 *
 * The count is the live region and the rows are not, which is what
 * `editor/schema-errors.tsx` does with the same list on the other screen.
 * Polite rather than assertive, because the list changes on every keystroke
 * while somebody is typing — and only the count, because a region holding the
 * rows would re-read every one of them each time a character lands.
 */
export function ProblemList({
  problems,
  onSelect,
}: {
  problems: Problem[]
  onSelect: (problem: Problem) => void
}) {
  return (
    <section aria-label="Problems" className="flex flex-col gap-1">
      <div role="status" aria-live="polite">
        <p className="text-sm font-medium text-destructive">
          {problems.length === 1
            ? '1 problem in this component'
            : `${problems.length} problems in this component`}
        </p>
      </div>
      <ul className="flex flex-col gap-1 text-sm">
        {problems.map((problem) => (
          <li key={`${problem.path}:${problem.message}`}>
            <button
              type="button"
              onClick={() => onSelect(problem)}
              className="rounded-sm text-left text-destructive underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              {problem.path ? <code className="font-mono text-xs">{problem.path}</code> : null}
              {problem.path ? ' — ' : null}
              {problem.message}
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
