import { useRef, useState } from 'react'
import { Image } from 'lucide-react'
import { AssetPicker } from '@/components/media/asset-picker'
import { Button } from '@/components/ui/button'

interface InsertAssetButtonProps {
  slug: string
  /**
   * Handed the chosen file's id once the dialog is gone; the caller writes the
   * pointer into the text and takes focus with it.
   */
  onInsert: (id: string) => void
}

/**
 * The JSON view's way to a file (spec §9.6): the same picker the form field
 * opens, with no `accept` because the text has no schema to ask.
 *
 * What the caller writes is the pointer and only the pointer —
 * `{ "$asset": "<id>" }` — because that is the only object delivery resolves
 * (§6.2). Nothing here checks whether the slot it lands in wants an image:
 * the text has no slots, and the schema problems list already places the
 * API's 422 on `content.<path>` if it turns out to be the wrong kind of file
 * for where it was put.
 *
 * The insert waits for the dialog to close rather than happening the moment a
 * file is chosen, and the wait is the whole trick: the editor takes focus with
 * the text it inserts, and a focus scope on its way out would otherwise put
 * the person back on this button — beside the text they were typing in,
 * instead of in it.
 */
export function InsertAssetButton({ slug, onInsert }: InsertAssetButtonProps) {
  const [open, setOpen] = useState(false)
  // Not state: what it holds is read once, by the close, and a render in
  // between would be a render for nothing.
  const chosen = useRef<string | null>(null)

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Image aria-hidden="true" />
        Insert file…
      </Button>
      {/* The picker closes itself once a file is taken, as it does for the
          form field: one dialog, one way of ending. */}
      <AssetPicker
        slug={slug}
        open={open}
        onOpenChange={setOpen}
        widget="file"
        onChoose={(asset) => {
          chosen.current = asset.id
        }}
        returnFocus={() => {
          const id = chosen.current
          // Cleared either way, so a dialog opened again and abandoned cannot
          // insert the file somebody chose the time before.
          chosen.current = null
          if (id === null) return false
          onInsert(id)
          return true
        }}
      />
    </>
  )
}
