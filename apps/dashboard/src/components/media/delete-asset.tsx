import { useState } from 'react'
import { assetInUseMessage, isApiError } from '@/api/errors'
import { useDeleteAsset, type AssetView } from '@/api/hooks/assets'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { AssetReferrers } from './use-asset-referrers'

interface DeleteAssetProps {
  slug: string
  asset: AssetView
  referrers: AssetReferrers
  onDeleted: () => void
}

/**
 * Deleting a file, which is deleting its URL everywhere it is embedded — so
 * the confirmation says exactly that (spec §9.3), and the button is taken
 * away up front while Used by is not empty, with the reason on it.
 *
 * `aria-disabled` rather than `disabled`, the trade the row menu and the Form
 * tab both make: the dialog still opens from it, because it is the
 * explanation, and a refusal nobody can read is a click that did nothing.
 * A 409 that comes back anyway lands in the same place as the reason, named
 * the same way, so the person is not told the same fact twice in two
 * different sentences.
 */
export function DeleteAsset({ slug, asset, referrers, onDeleted }: DeleteAssetProps) {
  const remove = useDeleteAsset(slug)
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      trigger={
        <Button
          // Grey rather than a dimmed red while it is refused, which is the
          // trade the version list already made for the same reason. White on
          // `--destructive` at half opacity measured **2.57:1** in Chrome,
          // settled, and 70% — the opacity the rest of the dashboard dims
          // with — does not rescue this pair either. axe reports neither,
          // because `opacity` on the element defeats its computation. The grey
          // says "not now" well above AA, and the dialog says why.
          variant={referrers.blocked ? 'secondary' : 'destructive'}
          size="sm"
          aria-disabled={referrers.blocked || undefined}
          aria-description={referrers.reason ?? undefined}
        >
          Delete file
        </Button>
      }
      open={open}
      onOpenChange={(next) => {
        setOpen(next)
        // A dialog reopened on last time's failure would be reporting an
        // attempt nobody has made yet.
        if (!next) setFailure(null)
      }}
      title="Delete this file?"
      target={asset.name}
      description="Its URL will stop working everywhere it is embedded."
      error={failure ?? referrers.refusal}
      confirmDisabled={referrers.blocked}
      confirmLabel="Delete file"
      destructive
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync(asset.id)
          onDeleted()
        } catch (error) {
          // The documents by name where the API named them: "remove it from
          // them first" is not actionable until you know which they are.
          setFailure(isApiError(error) ? assetInUseMessage(error) : copy.somethingWentWrong)
          throw error
        }
      }}
    />
  )
}
