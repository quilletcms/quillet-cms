import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { errorMessage } from '@/api/errors'
import { useDeleteDocument } from '@/api/hooks/documents'
import { projectQuery } from '@/api/hooks/projects'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { copy } from '@/lib/copy'
import { lakeKeyOf } from '@/lib/key'

interface DeleteLakeProps {
  slug: string
  env: string
  name: string
  /** Controlled by the page bar's menu, whose item opens this. */
  open: boolean
  onOpenChange(open: boolean): void
  /** After the delete went through: the page it was on is about nothing now. */
  onDeleted(): void
}

/**
 * Deleting a data lake, which is deleting the document it is — in the default
 * locale, the only one a lake lives in.
 *
 * The target is the key, spelled as every other tool spells it, because that
 * is exactly what is destroyed (§9.2). A refusal stays inside the dialog,
 * which only closes once `onConfirm` resolves: the person is looking at it,
 * and a message behind a modal is one nobody reads.
 */
export function DeleteLake({ slug, env, name, open, onOpenChange, onDeleted }: DeleteLakeProps) {
  // Already loaded by the shell; read here for its default locale only.
  const defaultLocale = useQuery(projectQuery(slug)).data?.defaultLocale
  const remove = useDeleteDocument(slug, env)
  const [failure, setFailure] = useState<string | null>(null)
  const key = lakeKeyOf(name)

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (next) setFailure(null)
        onOpenChange(next)
      }}
      title={copy.lakes.deleteTitle}
      target={key}
      description={copy.lakes.deleteDescription}
      error={failure}
      confirmDisabled={defaultLocale === undefined}
      confirmLabel={copy.lakes.deleteLake}
      destructive
      onConfirm={async () => {
        if (defaultLocale === undefined) return
        setFailure(null)
        try {
          await remove.mutateAsync({ key, locale: defaultLocale })
        } catch (error) {
          setFailure(errorMessage(error))
          throw error
        }
        onDeleted()
      }}
    />
  )
}
