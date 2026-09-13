import { useState } from 'react'
import { inUseMessage, isApiError } from '@/api/errors'
import { useDeleteDocument } from '@/api/hooks/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { copy } from '@/lib/copy'
import type { Referrers } from './use-referrers'
import type { TreeDocument } from '@/lib/tree'

interface DeleteDocumentProps {
  slug: string
  env: string
  document: TreeDocument
  /**
   * What points at this document, asked by the row once somebody reaches for
   * an action and shared with the menu — so the refusal the dialog opens
   * with is the one the menu item already said.
   */
  referrers: Referrers
  /**
   * A refusal the key itself makes — a singleton's instance (§6.6) — or `null`.
   *
   * Passed in as well as said in the menu because the Delete key opens this
   * dialog without going through the menu at all, and a confirmation that
   * offered to delete what cannot be deleted would be answered by a 422.
   */
  fixed: string | null
  /** Controlled by the row: the menu and the Delete key both open this. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where focus goes when the dialog closes — the row, as the tree decides. */
  onCloseAutoFocus?: (event: Event) => void
  /** Every locale is gone; said before the dialog closes on it. */
  onDeleted?: () => void
}

/**
 * Deleting a document, which means every locale of it.
 *
 * A document is one thing to the person looking at the tree and one row per
 * locale to the API, so the confirmation names the key and the locales, and the
 * deletes go one at a time. Sequential rather than parallel for the same reason
 * a rename is: if the third one fails, the dialog can say which two are gone.
 *
 * The failure is reported inside the dialog, which stays open — `ConfirmDialog`
 * only closes when `onConfirm` resolves — because the person is standing right
 * there and a message behind a dialog is a message nobody reads.
 *
 * No trigger of its own: the row renders the menu item and the hidden button
 * the Delete key reaches, and this is the confirmation both of them open.
 */
export function DeleteDocument({
  slug,
  env,
  document,
  referrers,
  fixed,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onDeleted,
}: DeleteDocumentProps) {
  const remove = useDeleteDocument(slug, env)
  const [failure, setFailure] = useState<string | null>(null)

  const locales = document.locales.join(', ')

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      onCloseAutoFocus={onCloseAutoFocus}
      title="Delete this document?"
      target={document.key}
      description={`Every locale goes: ${locales}. Its history is kept, and writing the key again brings the document back where it left off.`}
      // The API's refusal where there has been one, and otherwise the one this
      // already knows about: both are the same sentence in the same place. The
      // fixed key comes before the referrers, because it is the reason that
      // cannot be removed by going and editing something else.
      error={failure ?? fixed ?? referrers.refusal}
      confirmDisabled={fixed !== null || referrers.blocked}
      confirmLabel="Delete document"
      destructive
      onConfirm={async () => {
        setFailure(null)
        const deleted: string[] = []
        try {
          for (const locale of document.locales) {
            await remove.mutateAsync({ key: document.key, locale })
            deleted.push(locale)
          }
          onDeleted?.()
        } catch (error) {
          // The referrers by name, where the API named them: "remove those
          // references first" is not actionable until you know from where.
          const message = isApiError(error) ? inUseMessage(error) : copy.somethingWentWrong
          setFailure(
            deleted.length === 0
              ? message
              : `${message} ${deleted.join(', ')} was deleted; the rest is still there.`,
          )
          throw error
        }
      }}
    />
  )
}
