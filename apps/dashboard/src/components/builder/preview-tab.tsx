import { useEffect, useMemo, useState } from 'react'
import { useDocument } from '@/api/hooks/documents'
import { useValidateSchema } from '@/api/hooks/schemas'
import { SeoCards } from '@/components/preview/seo-cards'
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
import { PreviewFrame, WidthPicker, type PreviewWidth } from '@/lib/preview/frame'
import { placeholderBody } from '@/lib/preview/placeholder'
import { RenderedPreview } from '@/lib/preview/render'
import { readSeo } from '@/lib/preview/seo'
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
  const seo = readSeo(fields, body)
  // There is no document here to name the way `documentKey` does on the live
  // pane — this is a component, previewed before anything is written against
  // it — so the card's fallback URL is built from whichever instance is
  // chosen, or the component's own name while there is none of either.
  const documentKey = chosen?.key ?? name ?? 'preview'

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
        <WidthPicker value={width} onChange={setWidth} />
      </div>
      <PreviewFrame width={width}>
        {/* Drawn above the page here too (design §6), the same as the live
            pane — a group with the SEO role is never body content
            (`render.tsx`'s `Field`), so without this the builder's own
            Preview tab was the one screen that could never show the cards
            at all. */}
        {seo === null ? null : <SeoCards seo={seo} documentKey={documentKey} slug={slug} />}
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
