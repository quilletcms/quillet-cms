import { useEffect, useId, useState } from 'react'
import { useAsset, type AssetView } from '@/api/hooks/assets'
import { usePerson } from '@/api/hooks/auth'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { author } from '@/lib/author'
import { formatBytes } from '@/lib/format-bytes'
import { relativeTime } from '@/lib/relative-time'
import { AssetDetailsForm } from './asset-details-form'
import { AssetPreview } from './asset-preview'
import { AssetUsedBy } from './asset-used-by'
import { DeleteAsset } from './delete-asset'
import { useAssetReferrers } from './use-asset-referrers'

/** How long a copy's answer stays on screen before it stops being news. */
const COPIED_FOR = 2000

interface AssetSheetProps {
  slug: string
  /** The file that is open, or `null` for a closed sheet. */
  asset: AssetView | null
  defaultEnv: string
  onOpenChange: (open: boolean) => void
  /** Opens the file at full size, over the sheet and without closing it. */
  onPreview?: (asset: AssetView, opener?: HTMLElement) => void
}

/**
 * One file, beside the grid rather than instead of it (spec §9.3): what it
 * looks like, what it is called and what it shows, what it is, where it is
 * used, and the one way to get rid of it.
 */
export function AssetSheet({
  slug,
  asset: opened,
  defaultEnv,
  onOpenChange,
  onPreview,
}: AssetSheetProps) {
  // Held while the sheet closes: Radix keeps the panel mounted for its
  // slide-out, and a panel whose contents went first slides out empty.
  // Adjusted during the render that opens it rather than in an effect — React
  // re-runs this component before touching the DOM, so nothing is ever drawn
  // from the previous file.
  const [held, setHeld] = useState(opened)
  if (opened !== null && opened !== held) setHeld(opened)
  const asset = opened ?? held

  return (
    <Sheet open={opened !== null} onOpenChange={onOpenChange}>
      {asset ? (
        <AssetSheetBody
          // A new file is a new sheet: the form's fields, the copy
          // announcement and the delete dialog all belong to the file that was
          // opened, not to the one before it.
          key={asset.id}
          slug={slug}
          asset={asset}
          defaultEnv={defaultEnv}
          onDeleted={() => onOpenChange(false)}
          onPreview={onPreview}
        />
      ) : null}
    </Sheet>
  )
}

/** What a copy button last did, and how it should be heard. */
type Copied = 'done' | 'failed' | null

function AssetSheetBody({
  slug,
  asset: initial,
  defaultEnv,
  onDeleted,
  onPreview,
}: {
  slug: string
  asset: AssetView
  defaultEnv: string
  onDeleted: () => void
  onPreview?: (asset: AssetView, opener?: HTMLElement) => void
}) {
  // The tile's copy at once, the fetched one when it lands — so the sheet
  // opens full rather than on a skeleton, and an alt text saved a moment ago
  // is what the preview reads.
  const query = useAsset(slug, initial.id, { placeholderData: initial })
  const asset = query.data ?? initial
  const me = usePerson()
  const referrers = useAssetReferrers(slug, asset.id)
  const detailsId = useId()
  const [copied, setCopied] = useState<Copied>(null)

  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), COPIED_FOR)
    return () => clearTimeout(timer)
  }, [copied])

  async function copyText(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopied('done')
    } catch {
      // Denied permission, or a browser without the API — and the URL is on
      // screen and selectable, so the sentence says what did not happen
      // rather than pretending it did.
      setCopied('failed')
    }
  }

  return (
    <SheetContent
      side="right"
      className="gap-0 data-[side=right]:sm:max-w-lg"
      // Focus stays on the panel rather than diving into the first input:
      // Radix would focus `Name` *and select it*, so a sheet opened to look at
      // a file would be one keystroke away from renaming it — and a screen
      // reader would start on a text box instead of on the file's name.
      onOpenAutoFocus={(event) => {
        event.preventDefault()
        if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
      }}
    >
      <SheetHeader className="border-b">
        <SheetTitle className="truncate">{asset.name}</SheetTitle>
        <SheetDescription>{asset.mime}</SheetDescription>
      </SheetHeader>
      {/* The scroll is here and not on the panel: the close button is
          positioned against the panel, so a panel that scrolled would carry
          it off the top of the screen the moment somebody reached for Used by
          or Delete — both of which are below the fold on a laptop. */}
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4">
        {/* The fetched copy, so the full-size view reads an alt text saved a
            moment ago, as this preview does. */}
        <AssetPreview
          asset={asset}
          onOpen={onPreview ? (opener) => onPreview(asset, opener) : undefined}
        />

        <AssetDetailsForm slug={slug} asset={asset} />

        <section aria-labelledby={detailsId} className="flex min-w-0 flex-col gap-2">
          <h3 id={detailsId} className="font-heading text-sm font-medium">
            Details
          </h3>
          {/* A description list, and left as one: `role="list"` would make the
              terms and values children a list is not allowed to have. */}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">Type</dt>
            <dd className="min-w-0 break-words">{asset.mime}</dd>
            <dt className="text-muted-foreground">Size</dt>
            <dd className="tabular-nums">{formatBytes(asset.size)}</dd>
            <dt className="text-muted-foreground">Dimensions</dt>
            <dd className="tabular-nums">
              {asset.width !== null && asset.height !== null
                ? `${asset.width} × ${asset.height}`
                : '—'}
            </dd>
            <dt className="text-muted-foreground">Uploaded</dt>
            <dd>
              <time dateTime={asset.createdAt} title={asset.createdAt}>
                {relativeTime(asset.createdAt)}
              </time>{' '}
              by {author(asset.createdBy, me?.id)}
            </dd>
          </dl>

          <code className="mt-1 rounded bg-muted px-2 py-1 text-xs break-all">{asset.url}</code>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => void copyText(asset.url)}>
              Copy URL
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void copyText(`{ "$asset": "${asset.id}" }`)}
            >
              Copy as JSON
            </Button>
            {/* In the DOM from the first frame: a live region added at the
                moment its text arrives is a region a screen reader was not
                watching. The failure is a second element rather than other
                words in this one — "Could not copy." is something gone wrong,
                and an alert is what interrupts. */}
            <p role="status" aria-live="polite" className="text-xs text-muted-foreground">
              {copied === 'done' ? 'Copied' : ''}
            </p>
            {copied === 'failed' ? (
              <p role="alert" className="text-xs text-destructive">
                Could not copy.
              </p>
            ) : null}
          </div>
        </section>

        <AssetUsedBy slug={slug} asset={asset} defaultEnv={defaultEnv} />

        <div>
          <DeleteAsset slug={slug} asset={asset} referrers={referrers} onDeleted={onDeleted} />
        </div>
      </div>
    </SheetContent>
  )
}
