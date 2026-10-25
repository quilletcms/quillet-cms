import { useId, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { errorMessage } from '@/api/errors'
import { useDeleteProject } from '@/api/hooks/projects'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SettingsRow } from '@/components/form/settings-row'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * The last row of Settings › Project: deleting the project with everything in it.
 *
 * Confirmed by typing the project's name, not by a second click. Everything
 * else this dashboard confirms takes one thing away; this takes every
 * environment, document, asset, key and webhook at once and cannot be undone,
 * so the button stays unavailable until the person has written out which
 * project they mean — exactly, as the header shows it. Owners only: the
 * settings page draws this row for an owner alone, and the API refuses anybody
 * else with 403.
 * Afterwards there is no project page to stay on, so it goes to the projects.
 */
export function DeleteProject({ project }: { project: ProjectView }) {
  const navigate = useNavigate()
  const remove = useDeleteProject(project.slug)
  const [typed, setTyped] = useState('')
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()

  return (
    <SettingsRow
      title="Delete project"
      description="Removes the project and everything in it, for everybody. It cannot be undone."
    >
      <div>
        <ConfirmDialog
          trigger={
            <Button type="button" variant="destructive">
              Delete project…
            </Button>
          }
          title="Delete this project?"
          description={copy.deleteProject}
          target={project.name}
          body={
            // `pt-3`: `ConfirmDialog` lifts its body 8px towards the
            // description, under the header's solid sticky band, which would
            // otherwise hide the top of this label.
            <div className="flex flex-col gap-1.5 pt-3">
              <label htmlFor={inputId} className="font-medium">
                Type <span className="font-semibold">{project.name}</span> to confirm
              </label>
              <Input
                id={inputId}
                autoComplete="off"
                spellCheck={false}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
              />
            </div>
          }
          confirmLabel="Delete project"
          confirmDisabled={typed !== project.name}
          destructive
          error={error}
          onOpenChange={() => {
            setTyped('')
            setError(null)
          }}
          onConfirm={async () => {
            try {
              await remove.mutateAsync()
            } catch (err) {
              setError(errorMessage(err))
              throw err
            }
            await navigate({ to: '/' })
          }}
        />
      </div>
    </SettingsRow>
  )
}
