import { useState } from 'react'
import { componentInUseMessage } from '@/api/errors'
import { useDeleteDocument } from '@/api/hooks/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { componentLabel } from '@/lib/components'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']

interface DeleteComponentProps {
  slug: string
  /** The environment the component lives in. */
  env: string
  /** The project's default locale, where a component exists and nowhere else. */
  locale: string
  item: SchemaSummary
  /** Controlled by the row: the menu item opens this. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Why it cannot be deleted, as the menu item already said. */
  blockedBy: string | null
}

/**
 * Deleting a component, which is deleting the document it is.
 *
 * The failure is reported inside the dialog, which stays open —
 * `ConfirmDialog` only closes when `onConfirm` resolves — because the person is
 * standing right there and a message behind a modal is a message nobody reads.
 * The API's own 409 is what it says, with the things bound to the component
 * named: "in use" with nothing named is a refusal somebody cannot act on.
 *
 * No trigger of its own: the row renders the menu item, and this is the
 * confirmation it opens.
 */
export function DeleteComponent({
  slug,
  env,
  locale,
  item,
  open,
  onOpenChange,
  blockedBy,
}: DeleteComponentProps) {
  const remove = useDeleteDocument(slug, env)
  const [failure, setFailure] = useState<string | null>(null)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFailure(null)
        onOpenChange(next)
      }}
      title="Delete this component?"
      // The document, spelled the way every other tool spells it: that is the
      // exact thing being destroyed (§9.2), and a title alone would name two
      // components the same on a project that has two called "Hero".
      target={`${SCHEMAS_SEGMENT}/${item.name}`}
      description={`${componentLabel(item)} goes with it, and its history stays. Nothing that was made from it is touched, and a save of one will then be refused.`}
      error={failure ?? blockedBy}
      confirmDisabled={blockedBy !== null}
      confirmLabel="Delete component"
      destructive
      onConfirm={async () => {
        setFailure(null)
        try {
          await remove.mutateAsync({ key: `${SCHEMAS_SEGMENT}/${item.name}`, locale })
        } catch (error) {
          setFailure(componentInUseMessage(error))
          throw error
        }
      }}
    />
  )
}
