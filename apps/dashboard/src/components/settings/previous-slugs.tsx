import { useState } from 'react'
import { useRouter } from '@tanstack/react-router'
import { errorMessage } from '@/api/errors'
import { useForgetPreviousSlug } from '@/api/hooks/projects'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SettingsRow } from '@/components/form/settings-row'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * The slugs the project had before it was renamed, each with a way to let it go.
 *
 * Every one of them still answers for the project — API, delivery and asset
 * URLs written with it keep working — so removing one is the step that breaks
 * links, and is confirmed with the old slug named. Drawn only while there is
 * one: a row explaining an empty list would be furniture on every project
 * that was never renamed.
 *
 * A settings row of its own, after the project's form and outside it, for the
 * reason Search is (dashboard redesign §5.7): a removal happens the moment it
 * is confirmed, so it must not sit where Save changes looks like what sends it.
 */
export function PreviousSlugs({ project }: { project: ProjectView }) {
  if (project.previousSlugs.length === 0) return null
  return (
    <SettingsRow
      title="Old slugs"
      description="Each one still answers for this project, so links written with it keep working. Remove one to stop that and free it for another project."
    >
      <ul aria-label="Old slugs" className="flex flex-col divide-y rounded-lg border">
        {project.previousSlugs.map((previous) => (
          <PreviousSlug key={previous} project={project} previous={previous} />
        ))}
      </ul>
    </SettingsRow>
  )
}

function PreviousSlug({ project, previous }: { project: ProjectView; previous: string }) {
  const router = useRouter()
  const forget = useForgetPreviousSlug(project.slug)
  const [error, setError] = useState<string | null>(null)

  return (
    <li className="flex items-center justify-between gap-3 px-3 py-2">
      <span className="min-w-0 truncate font-mono text-sm">{previous}</span>
      <ConfirmDialog
        trigger={
          <Button type="button" variant="outline" size="sm" aria-label={`Remove ${previous}`}>
            Remove
          </Button>
        }
        title="Remove the old slug?"
        description={copy.removeOldSlug}
        target={previous}
        confirmLabel="Remove old slug"
        destructive
        error={error}
        onOpenChange={() => setError(null)}
        onConfirm={async () => {
          try {
            await forget.mutateAsync(previous)
          } catch (err) {
            setError(errorMessage(err))
            throw err
          }
          // The list is drawn from the shell's loader, like the rest of the page.
          await router.invalidate()
        }}
      />
    </li>
  )
}
