import { useRef, useState } from 'react'
import { Image } from 'lucide-react'
import type { AssetView } from '@/api/hooks/assets'
import { isPrivate } from '@/components/media/asset-meta'
import { AssetPicker } from '@/components/media/asset-picker'
import { copy } from '@/lib/copy'
import { TOOLBAR_BUTTON, type RovingItem } from './use-roving-toolbar'

interface MarkdownImageButtonProps extends RovingItem {
  slug: string
  /**
   * Handed the whole file once the dialog is gone, once per picture — so the
   * caller reads `url` and `alt` off the view rather than being given a pair
   * of strings somebody has already decided how to combine.
   */
  onInsert: (asset: AssetView) => void
}

/**
 * The way to a picture (spec §3.2): the project's media library, or an upload
 * into it, by exactly the rules an upload already follows.
 *
 * `widget="image"` is what pins the listing to `image/*` — the picker already
 * derives the family from the widget, so there is no second filter here to
 * disagree with it. `refusal` is what makes a private file visible and
 * unusable rather than absent: its URL is signed and expires, so a body
 * holding one would work until it did not.
 *
 * What is inserted is the asset's delivery *path* — `/d/v1/<slug>/assets/<id>`,
 * no `?w=` variant, because the site decides how to scale (§2) — and the file's
 * own `alt` as the image's, which the popover then lets this *use* of the file
 * override. `insert-picture.ts` composes it; `asset-path.ts` says why it is a
 * path and not the absolute `url` the view also carries.
 *
 * The insert waits for the dialog to close, which is `insert-asset-button.tsx`'s
 * trick and the same reason: the editor takes focus with the picture it
 * inserts, and a focus scope on its way out would otherwise put the person
 * back on this button, beside the text they were writing instead of in it.
 * That is also why an upload is collected rather than inserted where it lands
 * — the dialog closes itself once its files are home, and everything it
 * gathered goes in on the way out, in the order it arrived.
 */
export function MarkdownImageButton({ slug, onInsert, ...roving }: MarkdownImageButtonProps) {
  const [open, setOpen] = useState(false)
  // Not state: what it holds is read once, by the close, and a render in
  // between would be a render for nothing.
  const taken = useRef<AssetView[]>([])

  return (
    <>
      <button
        type="button"
        aria-label="Image"
        onClick={() => setOpen(true)}
        className={TOOLBAR_BUTTON}
        {...roving}
      >
        <Image aria-hidden="true" className="size-4" />
      </button>
      <AssetPicker
        slug={slug}
        open={open}
        onOpenChange={setOpen}
        widget="image"
        refusal={(asset) => (isPrivate(asset) ? copy.privateNotInMarkdown : null)}
        uploadDefaults={{ lockVisibility: 'public' }}
        onChoose={(asset) => taken.current.push(asset)}
        onUploaded={(asset) => taken.current.push(asset)}
        returnFocus={() => {
          const assets = taken.current
          // Cleared either way, so a dialog opened again and abandoned cannot
          // insert the file somebody chose the time before.
          taken.current = []
          // By id, because an upload that lands is also the highlight: a file
          // fast enough to be uploaded and chosen is one file, not two.
          const seen = new Set<string>()
          let inserted = false
          for (const asset of assets) {
            if (seen.has(asset.id)) continue
            seen.add(asset.id)
            onInsert(asset)
            inserted = true
          }
          return inserted
        }}
      />
    </>
  )
}
