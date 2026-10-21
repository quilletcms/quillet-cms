import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { CircleAlert } from 'lucide-react'
import { useValidateSchema, type SchemaMode } from '@/api/hooks/schemas'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NewInstanceDialog } from './new-instance-dialog'
import { cn } from 'cn'
import { folderOf } from '@/lib/key'
import { instanceLabel } from '@/lib/components'
import { documentPath } from '@/lib/tree'
import type { components } from '@/api/schema'

type ValidateResult = components['schemas']['ValidateResult']
type ProjectView = components['schemas']['ProjectView']
type SchemaSummary = components['schemas']['SchemaSummary']

/** What one answer names, as the route caps it (`MAX_VALIDATED` in the API). */
const CAP = 500

/** The two versions of the world a check can be run against. */
const MODES: { value: SchemaMode; label: string }[] = [
  { value: 'current', label: 'Draft' },
  { value: 'published', label: 'Published' },
]

interface InstancesListProps {
  project: ProjectView
  /** The environment the instances live in. */
  env: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  /** The component, as the API knows it. */
  name: string
  /**
   * The component's own row, where the library has read it.
   *
   * Only for the action: making an instance needs the summary, and a panel that
   * could not offer it would be the dead end this list replaced.
   */
  item?: SchemaSummary
}

/**
 * Every instance of one component, and what is wrong with each (§6.4).
 *
 * The label is `preview ?? title ?? key` (§8.3), which is the one rule the
 * whole dashboard names an instance by. The key stays on the row in mono
 * whatever the label is: it is the address, and a list of previews with no
 * addresses is a list nobody can act on.
 *
 * The check runs when this mounts and not before. It is a job with a cost — the
 * API re-validates every bound document — so it is asked for, never done on the
 * way past. Which is also why the caller mounts this only when its panel is on
 * show.
 */
export function InstancesList({ project, env, urlEnv, name, item }: InstancesListProps) {
  const slug = project.slug
  const [creating, setCreating] = useState(false)
  const [mode, setMode] = useState<SchemaMode>('current')
  const validate = useValidateSchema(slug, env)
  const { mutate, reset } = validate

  // On mount and on the mode changing rather than in a click handler, so that
  // leaving and coming back re-runs the check: the point of coming back is that
  // something was fixed.
  useEffect(() => {
    reset()
    mutate({ name, mode })
  }, [name, mode, mutate, reset])

  const results = validate.data?.results ?? []

  return (
    <>
      {/* What the list is, which the sheet's header used to say. The list
          outlived the sheet and the sentence is still the one thing that
          explains what "in force for" means here. */}
      <p className="px-4 pb-3 text-sm text-muted-foreground">
        Every document this component is in force for, and whether it still matches.
      </p>
      <div className="px-4 pb-4">
        <ModeToggle value={mode} onChange={setMode} />
      </div>

      {item === undefined || item.singleton ? null : (
        <NewInstanceDialog
          project={project}
          env={env}
          urlEnv={urlEnv}
          item={item}
          open={creating}
          onOpenChange={setCreating}
        />
      )}

      {validate.isError ? (
        <ErrorState
          error={validate.error}
          onRetry={() => validate.mutate({ name, mode })}
          className="m-4"
        />
      ) : /* Idle counts as loading: the effect above starts the check in the
            same commit this mounts in, so the gap is a frame, and a branch of
            its own would be a state nobody ever sees. */
      !validate.isSuccess ? (
        <LoadingState label="Loading instances" rows={3} className="p-4" />
      ) : results.length === 0 ? (
        <EmptyState
          title="No instances yet"
          description="An instance is a document made from this component. Create one, or make this component a folder's default, and every one of them is listed here."
          className="m-4"
          // The action where the emptiness is. A singleton has no second
          // instance to make, so it is offered nothing here — its one instance
          // is reached from the library's own cell. Outline, because the
          // builder's Publish above is the screen's one primary (spec §4).
          action={
            item === undefined || item.singleton ? undefined : (
              <Button variant="outline" onClick={() => setCreating(true)}>
                New instance
              </Button>
            )
          }
        />
      ) : (
        <>
          <ul className="divide-y border-t">
            {results.map((result) => (
              <Instance
                key={`${result.key}@${result.locale}`}
                slug={slug}
                urlEnv={urlEnv}
                result={result}
              />
            ))}
          </ul>
          {/* The route answers at most this many, so a full page is "the first
              500" rather than "all of them" — and saying so is the difference
              between a list and a list somebody trusts. */}
          {results.length >= CAP ? (
            <p className="border-t px-4 py-3 text-xs text-muted-foreground">
              The first {CAP} instances are listed.
            </p>
          ) : null}
        </>
      )}
    </>
  )
}

/**
 * Which version of the component, and of each body, the check reads.
 *
 * A radio group, which is what two mutually exclusive choices are: a screen
 * reader announces "Check against, Draft, selected, 1 of 2". Arrow keys move
 * between the two, and the roving tab stop is the checked one.
 */
function ModeToggle({
  value,
  onChange,
}: {
  value: SchemaMode
  onChange: (next: SchemaMode) => void
}) {
  return (
    <div
      role="radiogroup"
      aria-label="Check against"
      className="flex w-fit rounded-lg border border-input p-0.5"
    >
      {MODES.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          tabIndex={value === option.value ? 0 : -1}
          onClick={() => onChange(option.value)}
          onKeyDown={(event) => {
            // Two options, so either arrow means "the other one" — and the
            // focus follows the selection, which is what the pattern asks for
            // when choosing is free.
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
            event.preventDefault()
            const other = option.value === 'current' ? 'published' : 'current'
            onChange(other)
            const sibling =
              event.currentTarget[
                option.value === 'current' ? 'nextElementSibling' : 'previousElementSibling'
              ]
            if (sibling instanceof HTMLElement) sibling.focus()
          }}
          className={cn(
            'rounded-md px-3 py-1 text-sm outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
            value === option.value
              ? 'bg-muted font-medium text-foreground'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/**
 * One instance: what it is called, where it lives, and whether it matches.
 *
 * The count of problems rather than the problems themselves, and deliberately:
 * a list is a list of places to go, and a document with nine problems still
 * needs opening to fix any of them — which is what the link is for. The rest
 * are in the editor, under the fields they belong to.
 *
 * "Valid" and "3 problems" are words rather than colours, because a green tick
 * is not a verdict to anybody who cannot tell green from red (§9.4).
 */
function Instance({
  slug,
  urlEnv,
  result,
}: {
  slug: string
  urlEnv: string | undefined
  result: ValidateResult
}) {
  const problems = Object.keys(result.fields).length
  return (
    <li className="flex items-start justify-between gap-3 px-4 py-3">
      <div className="min-w-0">
        <Link
          to={documentPath(slug, result.key)}
          search={{ env: urlEnv, locale: result.locale, prefix: folderOf(result.key) }}
          className="block w-fit rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {instanceLabel({ preview: result.preview, title: null, key: result.key })}
        </Link>
        <p className="truncate font-mono text-xs text-muted-foreground">{result.key}</p>
        <p className="text-xs text-muted-foreground">{result.locale}</p>
      </div>
      {/* The destructive *variant* is a tinted background — `--destructive` on
          `--destructive/10` measures 4.0:1 (axe, this sheet at 1280 and 1024),
          under the 4.5:1 twelve-pixel text owes anybody. The same red on the
          sheet's own ground measures 4.77:1, which is the pairing every
          `FieldError` in the dashboard already uses, so the tint goes and an
          outline takes its place. The word is the verdict either way (§9.4). */}
      <Badge
        variant={result.valid ? 'secondary' : 'outline'}
        className={cn('shrink-0', !result.valid && 'border-destructive/40 text-destructive')}
      >
        {result.valid ? null : <CircleAlert aria-hidden="true" />}
        {result.valid ? 'Valid' : problems === 1 ? '1 problem' : `${problems} problems`}
      </Badge>
    </li>
  )
}
