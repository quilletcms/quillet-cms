import { useId, useState } from 'react'
import { cn } from 'cn'
import { X } from 'lucide-react'
import { isApiError } from '@/api/errors'
import { useAsset } from '@/api/hooks/assets'
import { FieldLayout } from '@/components/form/field'
import { AssetPicker } from '@/components/media/asset-picker'
import { AssetThumb } from '@/components/media/asset-tile'
import { Button } from '@/components/ui/button'
import { formatBytes } from '@/lib/format-bytes'
import { ASSET, assetUseOf } from '@/lib/asset-use'
import { isObject } from '@/lib/json-schema-problems'
import { WIDGET_FAMILY, WIDGET_NOUN } from '@/lib/mime'
import { AssetUseFields } from './asset-use-fields'
import type { LeafSpec } from '@/lib/schema-form/simple-schema'

interface AssetFieldProps {
  slug: string
  spec: Extract<LeafSpec, { kind: 'asset' }>
  value: unknown
  /** The whole property's new value, or `undefined` to take it off the body. */
  onChange: (next: unknown) => void
  error?: string
}

/**
 * A file, chosen from the project's assets (spec §9.5).
 *
 * The shape written is the contract: `{ "$asset": "<id>" }`, optionally with
 * `alt`, `caption` and `decorative` — what *this* use says about the file —
 * and no other key, because that is the only object delivery resolves (§6.2).
 * So the three travel through a "Change", which is the point of them (the file
 * is what changed, not what this page says about it), and anything else the
 * property happened to carry does not: an object with a `width` in it was
 * never an asset pointer, and keeping the key would keep a value that resolves
 * to nothing.
 *
 * A value that cannot be shown — deleted, or the wrong type for an `image`
 * widget — keeps its place with a sentence under it rather than being cleared:
 * clearing would turn "wrong" into "gone" without anybody deciding it, and the
 * API's 422 on save replaces the sentence word for word.
 */
export function AssetField({ slug, spec, value, onChange, error }: AssetFieldProps) {
  const held = isObject(value) ? value : {}
  const id = typeof held[ASSET] === 'string' ? held[ASSET] : ''
  const use = assetUseOf(held)
  const hintId = useId()
  const [open, setOpen] = useState(false)
  const asset = useAsset(slug, id, { enabled: id !== '' })
  // The family the widget insists on, where it insists on one: `image` and
  // `video` both do and `file` takes any type, which is the same three-way
  // split the API's own target check makes (§8.3).
  const family = WIDGET_FAMILY[spec.media]
  const chooseLabel = `Choose ${WIDGET_NOUN[spec.media]}`

  const notFound = asset.isError && isApiError(asset.error) && asset.error.status === 404
  const wrongType =
    family !== undefined && asset.data !== undefined && !asset.data.mime.startsWith(family)
  // Only while the server has not said something better. Its sentence replaces
  // this one rather than joining it — two ways of saying one refusal read as
  // two refusals.
  const hint =
    error !== undefined || !(notFound || wrongType)
      ? null
      : family === undefined
        ? 'This file was not found.'
        : `This file was not found or is not ${WIDGET_NOUN[spec.media]}.`

  return (
    <FieldLayout label={spec.label} help={spec.help} error={error} required={spec.required}>
      {(wiring) => (
        <div
          // A group rather than a control: there is no one element that holds
          // the value, and the thumbnail, the name and the two buttons are one
          // thing named once. `aria-label` because the layout's `<label>`
          // names labelable elements and a `div` is not one.
          role="group"
          id={wiring.id}
          aria-label={spec.label}
          aria-describedby={
            [wiring['aria-describedby'], hint ? hintId : null].filter(Boolean).join(' ') ||
            undefined
          }
          // The server's verdict, or this control's own: a value it cannot
          // resolve is wrong whether or not a save has said so yet, and a
          // group that says nothing here leaves the problem visible to a
          // sighted reader and invisible to everybody else.
          aria-invalid={wiring['aria-invalid'] ?? (hint === null ? undefined : true)}
          className="flex flex-col gap-2 rounded-lg border p-3"
        >
          {id === '' ? (
            <div>
              <Button type="button" variant="outline" onClick={() => setOpen(true)}>
                {chooseLabel}
              </Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <div className="size-16 shrink-0 overflow-hidden rounded bg-muted">
                {asset.data && !wrongType ? <AssetThumb asset={asset.data} /> : null}
              </div>
              <div className="min-w-0 flex-1">
                {/* The id while the file is still being fetched, and for one
                    that is gone: it is the only true thing known about the
                    value, and a blank line would read as an empty field.

                    It wraps where a name truncates. An id is 26 characters
                    with no word breaks in it, so `truncate` drew nine of them
                    and an ellipsis — which names nothing at all, and is the
                    one case where the whole string is the information. The
                    `title` is for the wrap that still runs out of room. */}
                <p
                  title={asset.data ? undefined : id}
                  className={cn(
                    'text-sm',
                    asset.data
                      ? 'truncate font-medium'
                      : 'font-mono break-all text-muted-foreground',
                  )}
                >
                  {asset.data?.name ?? id}
                </p>
                {asset.data ? (
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {formatBytes(asset.data.size)}
                  </p>
                ) : null}
              </div>
              <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
                Change
              </Button>
              {/* Takes the property off the body entirely, as the reference
                  picker's Clear does: a property pointing at nothing is a
                  property the document does not have. */}
              <Button type="button" variant="ghost" size="sm" onClick={() => onChange(undefined)}>
                <X aria-hidden="true" />
                Clear
              </Button>
            </div>
          )}
          {/* Only once the file is known: the default description is half of
              what these controls say, and offering "Use default description"
              beside a file that may not exist would be offering to inherit
              from nothing. */}
          {id !== '' && asset.data !== undefined ? (
            <AssetUseFields
              id={wiring.id}
              use={use}
              defaultAlt={asset.data.alt}
              onChange={(next) => onChange({ [ASSET]: id, ...next })}
            />
          ) : null}
          {/* A problem under a control reads as a problem (v1 §9.2): the same
              size and colour the API's 422 gets from `FieldError` one level
              out, because it is the same refusal said a moment earlier. Not a
              live region, though — it is a fact about the value that was
              already there, and the description it is wired into is what a
              screen reader reads on the way in. */}
          {hint ? (
            <p id={hintId} className="text-sm text-destructive">
              {hint}
            </p>
          ) : null}
          <AssetPicker
            slug={slug}
            open={open}
            onOpenChange={setOpen}
            widget={spec.media}
            accept={spec.accept}
            maxBytes={spec.maxBytes}
            // The use survives the file: somebody swapping the photo on a page
            // has not changed what the page says about it.
            onChoose={(chosen) => onChange({ [ASSET]: chosen.id, ...use })}
          />
        </div>
      )}
    </FieldLayout>
  )
}
