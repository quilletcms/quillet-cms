import { useEffect, useMemo, useState } from 'react'
import { useDocument } from '@/api/hooks/documents'
import { useValidateSchema } from '@/api/hooks/schemas'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { instanceLabel } from '@/lib/components'
import { isObject } from '@/lib/json-schema-problems'
import { PreviewFrame, PREVIEW_WIDTHS, type PreviewWidth } from '@/lib/preview/frame'
import { placeholderBody } from '@/lib/preview/placeholder'
import { RenderedPreview } from '@/lib/preview/render'
import { analyseSchema } from '@/lib/schema-form/simple-schema'

/** What the preview is drawn from: synthetic content, or one instance. */
const PLACEHOLDER = '__placeholder__'

export interface PreviewTabProps {
  /** The draft schema as it stands, whichever tab is authoritative. */
  schema: unknown
  /** The embedded components the analysis resolves `$ref`s against. */
  refs: Record<string, unknown>
  slug: string
  /** The environment the component's instances live in. */
  env: string
  /** The component's own name, or `null` on the New component screen. */
  name: string | null
}

/**
 * One option the picker offers: an instance, addressed by key and locale.
 *
 * A locale of its own rather than folded into the key, because the same key
 * can hold more than one — `landing/hero`'s `en-US` and `de-DE` rows are two
 * different bodies and two different options.
 */
interface InstanceOption {
  key: string
  locale: string
  label: string
}

/** The `value` a `SelectItem` carries for one instance option. */
function optionValue(option: Pick<InstanceOption, 'key' | 'locale'>): string {
  return `${option.key}@${option.locale}`
}

/**
 * The component, drawn as a page would show it (design §7.1).
 *
 * Reads the draft rather than the saved schema, so adding or reordering a field
 * redraws it. That is the tab's value: the alternative is saving, navigating to
 * an instance, and looking.
 *
 * The instance picker is filled from `useValidateSchema` — the same check the
 * Instances tab already runs — rather than a second listing, and a body is
 * fetched for at most one instance: the one actually chosen. Filling the
 * dropdown itself needs no body, only a key, a locale and a label, so asking
 * for every instance's content just to populate a `<select>` would be exactly
 * the fan-out the preview exists to spare the API.
 */
export function PreviewTab({ schema, refs, slug, env, name }: PreviewTabProps) {
  const [source, setSource] = useState<string>(PLACEHOLDER)
  const [width, setWidth] = useState<PreviewWidth>('desktop')

  const validate = useValidateSchema(slug, env)
  const { mutate, reset } = validate
  useEffect(() => {
    if (name === null) return
    reset()
    mutate({ name })
  }, [name, mutate, reset])

  const options: InstanceOption[] = useMemo(
    () =>
      (validate.data?.results ?? []).map((result) => ({
        key: result.key,
        locale: result.locale,
        label: instanceLabel({ preview: result.preview, title: null, key: result.key }),
      })),
    [validate.data],
  )
  const chosen = useMemo(
    () => options.find((option) => optionValue(option) === source),
    [options, source],
  )

  // Enabled only once an instance is actually chosen, and only for that one:
  // the picker's other rows never cost a request unless somebody picks them.
  const chosenDoc = useDocument(slug, env, chosen?.key ?? '', chosen?.locale ?? '', {
    enabled: chosen !== undefined,
  })

  const analysis = useMemo(() => analyseSchema(schema, refs), [schema, refs])
  const fields = useMemo(() => (analysis.simple === true ? analysis.fields : []), [analysis])

  const body = useMemo(() => {
    if (chosen === undefined) return placeholderBody(fields)
    return isObject(chosenDoc.data?.content) ? chosenDoc.data.content : {}
  }, [chosen, chosenDoc.data, fields])

  if (analysis.simple === false) {
    return (
      <p className="text-muted-foreground text-sm">
        {analysis.reason} The preview draws the fields a form can hold, so there is nothing to show
        for this one.
      </p>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-4">
        <div className="flex items-center gap-2">
          <Label htmlFor="preview-data">Preview data</Label>
          <Select value={source} onValueChange={setSource}>
            <SelectTrigger id="preview-data" className="w-56" aria-label="Preview data">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={PLACEHOLDER}>Placeholder</SelectItem>
              {options.map((option) => (
                <SelectItem key={optionValue(option)} value={optionValue(option)}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <PreviewWidthPicker value={width} onChange={setWidth} />
      </div>
      <PreviewFrame width={width}>
        <RenderedPreview
          fields={fields}
          body={body}
          mode={chosen === undefined ? 'placeholder' : 'content'}
          slug={slug}
        />
      </PreviewFrame>
    </div>
  )
}

/**
 * The three device widths, as a radio group rather than a tablist (RULING 7):
 * choosing one narrows the same frame, it does not swap panels, so `Tabs`
 * would misdescribe the control — and there is no `ToggleGroup` primitive in
 * this dashboard to reach for instead. Modelled on `ModeToggle` in
 * `instances-list.tsx`, the pattern this codebase already uses for a small,
 * mutually exclusive choice.
 */
function PreviewWidthPicker({
  value,
  onChange,
}: {
  value: PreviewWidth
  onChange: (next: PreviewWidth) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Preview width"
      className="flex w-fit rounded-lg border p-0.5"
    >
      {PREVIEW_WIDTHS.map((entry) => (
        <button
          key={entry.value}
          type="button"
          role="radio"
          aria-checked={value === entry.value}
          tabIndex={value === entry.value ? 0 : -1}
          onClick={() => onChange(entry.value)}
          onKeyDown={(event) => {
            const at = PREVIEW_WIDTHS.findIndex((option) => option.value === entry.value)
            const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
            if (step === 0) return
            event.preventDefault()
            const next = PREVIEW_WIDTHS[(at + step + PREVIEW_WIDTHS.length) % PREVIEW_WIDTHS.length]
            onChange(next.value)
            const sibling =
              event.currentTarget[step === 1 ? 'nextElementSibling' : 'previousElementSibling']
            if (sibling instanceof HTMLElement) sibling.focus()
          }}
          className={[
            'rounded-md px-3 py-1 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
            value === entry.value
              ? 'bg-muted font-medium text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          ].join(' ')}
        >
          {entry.label}
        </button>
      ))}
    </div>
  )
}
