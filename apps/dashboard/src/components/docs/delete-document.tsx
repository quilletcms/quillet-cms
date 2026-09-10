import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { isApiError } from '@/api/errors'
import { useDeleteDocument } from '@/api/hooks/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { TreeDocument } from '@/lib/tree'

interface DeleteDocumentProps {
  slug: string
  env: string
  document: TreeDocument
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
 */
export function DeleteDocument({ slug, env, document }: DeleteDocumentProps) {
  const remove = useDeleteDocument(slug, env)
  const [failure, setFailure] = useState<string | null>(null)

  const locales = document.locales.join(', ')

  return (
    <ConfirmDialog
      trigger={
        // Out of the tab order, and reachable with Delete instead — see the
        // note on the rename trigger. `data-row-action` is how the tree's
        // keyboard finds it.
        <Button
          variant="ghost"
          size="icon"
          tabIndex={-1}
          data-row-action="delete"
          aria-label={`Delete ${document.key}`}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      }
      title="Delete this document?"
      target={document.key}
      description={
        <>
          <span className="block">
            Every locale goes: {locales}. Its history is kept, and writing the key again brings the
            document back where it left off.
          </span>
          {failure ? (
            <span role="alert" className="mt-2 block text-destructive">
              {failure}
            </span>
          ) : null}
        </>
      }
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
        } catch (error) {
          const message = isApiError(error) ? error.message : copy.somethingWentWrong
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
