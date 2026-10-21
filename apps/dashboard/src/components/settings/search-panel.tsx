import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { useRouter } from '@tanstack/react-router'
import { ApiError, errorMessage } from '@/api/errors'
import { environmentsQuery } from '@/api/hooks/environments'
import { useUpdateProject } from '@/api/hooks/projects'
import { useReindexSearch } from '@/api/hooks/search'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { SettingsRow } from '@/components/form/settings-row'
import { Banner } from '@/components/states/banner'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The project's switch, read the way the API reads it: absent means on. */
function enabledOf(project: ProjectView): boolean {
  const search = (project.settings as { search?: { enabled?: boolean } } | undefined)?.search
  return search?.enabled !== false
}

/**
 * Whether the site may search this project, and the button that repairs the
 * index behind it (spec §9).
 *
 * Two controls and nothing else in this slice. The document editor's
 * `Searchable` select and the folder settings' `searchable` are unchanged —
 * they already exist, they already mean this, and this slice is what finally
 * makes them do something.
 *
 * Turning it **off** is confirmed and turning it on is not, because the two
 * are not symmetrical: off deletes the project's entries, and rebuilding them
 * is a walk of every published document in every environment. Turning it on
 * costs the person nothing and asks nothing.
 *
 * The switch is written through `PATCH /projects/:project`, whose `settings`
 * is a **full replacement** of the bag — so the rest of it is sent back with
 * the one key this panel owns rather than the key alone.
 *
 * The router is invalidated after the save, for the reason `ProjectForm` does
 * it: the project this panel draws comes from the shell's loader, so a write
 * that only reached the query cache would leave the switch showing the value
 * it had before it was pressed.
 *
 * The button rebuilds the project's **default** environment, which is the one
 * a site is almost always reading; the route is per environment because the
 * index is, and an owner who needs another one calls it directly. That is
 * named on screen rather than implied.
 *
 * A settings row of its own, after the project's form and outside it
 * (dashboard redesign §5.7's ruling): the switch keeps saving the moment it
 * changes, so it must not sit where Save changes looks like what sends it. The
 * row says as much in its description.
 */
export function SearchPanel({ project }: { project: ProjectView }) {
  const router = useRouter()
  const update = useUpdateProject(project.slug)
  const environments = useQuery(environmentsQuery(project.slug))
  const primary = environments.data?.find((environment) => environment.isDefault)
  const reindex = useReindexSearch(project.slug, primary?.key ?? '')
  const [confirming, setConfirming] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const [indexed, setIndexed] = useState<number | null>(null)
  const id = useId()

  const enabled = enabledOf(project)

  const setEnabled = async (next: boolean) => {
    setFailure(null)
    setIndexed(null)
    await update.mutateAsync({ settings: { ...project.settings, search: { enabled: next } } })
    await router.invalidate()
  }

  return (
    <SettingsRow
      title="Search"
      description="Lets sites ask the delivery API which published pages answer a question. Saves as soon as you change it."
    >
      {indexed !== null ? <Banner tone="success">{copy.search.indexed(indexed)}</Banner> : null}
      {failure !== null ? <Banner tone="error">{failure}</Banner> : null}

      <div className="flex items-start gap-2 text-sm">
        <Checkbox
          id={`${id}-enabled`}
          className="mt-0.5"
          checked={enabled}
          aria-describedby={`${id}-help`}
          disabled={update.isPending}
          onCheckedChange={(checked) => {
            // Off is destructive and is confirmed; on is not.
            if (checked === true) {
              void setEnabled(true).catch((err: unknown) => setFailure(errorMessage(err)))
              return
            }
            setConfirming(true)
          }}
        />
        <div>
          <label htmlFor={`${id}-enabled`} className="font-medium">
            {copy.search.label}
          </label>
          <p id={`${id}-help`} className="text-muted-foreground">
            {copy.search.help}
          </p>
        </div>
      </div>

      <div className="flex flex-col gap-1">
        <div>
          <Button
            type="button"
            variant="outline"
            disabled={!enabled || reindex.isPending || primary === undefined}
            onClick={() => {
              setFailure(null)
              setIndexed(null)
              reindex.mutate(undefined, {
                onSuccess: (counts) => setIndexed(counts.documents),
                onError: (err: unknown) =>
                  setFailure(
                    // The limiter's own sentence, because the platform's
                    // "Too many attempts" says nothing about what the limit is
                    // or how long it lasts.
                    err instanceof ApiError && err.status === 429
                      ? copy.search.rebuildRateLimited
                      : errorMessage(err),
                  ),
              })
            }}
          >
            {copy.search.rebuild}
          </Button>
        </div>
        <p className="text-sm text-muted-foreground">
          {copy.search.rebuildHelp}
          {primary ? ` Rebuilds ${primary.name}.` : ''}
        </p>
      </div>

      <ConfirmDialog
        open={confirming}
        onOpenChange={(next) => {
          if (!next) setFailure(null)
          setConfirming(next)
        }}
        title={copy.search.turnOffTitle}
        target={project.name}
        description={copy.search.turnOff}
        confirmLabel={copy.search.turnOffConfirm}
        error={failure}
        onConfirm={async () => {
          setFailure(null)
          try {
            await setEnabled(false)
            setConfirming(false)
          } catch (err) {
            setFailure(errorMessage(err))
            throw err
          }
        }}
      />
    </SettingsRow>
  )
}
