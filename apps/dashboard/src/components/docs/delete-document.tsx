import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { inUseMessage, isApiError } from '@/api/errors'
import { useDeleteDocument } from '@/api/hooks/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import { useReferrers } from './use-referrers'
import type { TreeDocument } from '@/lib/tree'

interface DeleteDocumentProps {
  slug: string
  env: string
  /**
   * Which locale the referrers are counted in — the project's default, because
   * a reference names no locale and the answer is the same in all of them.
   * Asking in one locale is what keeps the tree to one query per row.
   */
  locale: string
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
export function DeleteDocument({ slug, env, locale, document }: DeleteDocumentProps) {
  const remove = useDeleteDocument(slug, env)
  const [failure, setFailure] = useState<string | null>(null)
  // Said before the dialog, because a delete that cannot go through is better
  // stopped at the button than refused after a confirmation. The API is still
  // the gate — see `useReferrers` — so this only ever removes an action that
  // was going to fail anyway.
  const referrers = useReferrers(slug, env, document.key, locale)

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
          // `aria-disabled` rather than `disabled`, as the Form tab is: a
          // control that cannot be reached can never say why it is there.
          // `title` is the visible half of the same sentence, and the click is
          // stopped here — Radix's trigger skips its own handler when the
          // child's has prevented the default.
          aria-disabled={referrers.blocked || undefined}
          aria-description={referrers.reason ?? undefined}
          title={referrers.reason ?? undefined}
          className={referrers.blocked ? 'opacity-50' : undefined}
          onClick={(event) => {
            if (referrers.blocked) event.preventDefault()
          }}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      }
      title="Delete this document?"
      target={document.key}
      description={`Every locale goes: ${locales}. Its history is kept, and writing the key again brings the document back where it left off.`}
      error={failure}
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
