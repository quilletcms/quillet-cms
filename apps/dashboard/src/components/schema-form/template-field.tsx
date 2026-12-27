import { useLayoutEffect, useRef } from 'react'
import { FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { placeholderProblem, placeholderToken } from '@/lib/placeholders'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

type TemplateSpec = Extract<LeafSpec, { kind: 'template' }>

/** Where the caret was when the box last had focus: the span a press replaces. */
type Selection = { start: number; end: number }

interface TemplateFieldProps {
  spec: TemplateSpec
  value: unknown
  /** The property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * Text a client fills in, with its placeholders one press away.
 *
 * A button per declared name writes `{{ name }}` where the caret was — over
 * whatever was selected — and puts the caret back after it, so a sentence can
 * be typed and filled in without leaving the keyboard for long. A box that was
 * never focused takes the name at its end.
 *
 * What the save would refuse is said under the box while it is being typed,
 * in the API's own sentence (`placeholders.ts`): the rule is a fact about the
 * text as a whole, so there is nothing to wait for. An empty box says nothing,
 * since an empty field is not on the body and the schema answers for that. The
 * server's own verdict, once there is one, is shown in place of this one
 * rather than beside it: they are the same sentence about the same text.
 */
export function TemplateField({ spec, value, onChange, error }: TemplateFieldProps) {
  const text = typeof value === 'string' ? value : ''
  const box = useRef<HTMLTextAreaElement>(null)
  const selection = useRef<Selection | null>(null)
  /** Where the caret goes once the inserted text is on screen. */
  const caret = useRef<number | null>(null)

  // After the render that holds the new text, not in the press: the box's
  // value is React's, and a caret set before it has been written is set on
  // the old text.
  useLayoutEffect(() => {
    const at = caret.current
    if (at === null || box.current === null) return
    caret.current = null
    box.current.focus()
    box.current.setSelectionRange(at, at)
  })

  const write = (next: string) => onChange(next === '' ? undefined : next)

  function insert(name: string): void {
    const { start, end } = selection.current ?? { start: text.length, end: text.length }
    const token = placeholderToken(name)
    caret.current = start + token.length
    write(text.slice(0, start) + token + text.slice(end))
  }

  const problem = text === '' ? null : placeholderProblem(text, spec.placeholders)

  return (
    <FieldLayout
      label={spec.label}
      help={spec.help}
      error={error ?? problem ?? undefined}
      required={spec.required}
    >
      {(wiring) => (
        <div className="flex flex-col gap-2">
          <Textarea
            {...wiring}
            ref={box}
            aria-required={spec.required || undefined}
            rows={3}
            value={text}
            onChange={(event) => write(event.target.value)}
            // Read on the way out, which is the moment a press on a button
            // below takes the focus — and the last moment the box still says
            // where its caret is.
            onBlur={(event) => {
              selection.current = {
                start: event.currentTarget.selectionStart,
                end: event.currentTarget.selectionEnd,
              }
            }}
          />
          {spec.placeholders.length > 0 ? (
            <div role="group" aria-label="Insert a placeholder" className="flex flex-wrap gap-1.5">
              {spec.placeholders.map((name) => (
                <Button
                  key={name}
                  type="button"
                  variant="outline"
                  size="sm"
                  className="font-mono text-xs"
                  onClick={() => insert(name)}
                >
                  {placeholderToken(name)}
                </Button>
              ))}
            </div>
          ) : null}
        </div>
      )}
    </FieldLayout>
  )
}
