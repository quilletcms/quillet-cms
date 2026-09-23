import { useState } from 'react'
import { createFileRoute, getRouteApi, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { useCompare, type CompareInput, type ScopeEntry } from '@/api/hooks/promotion'
import { CompareTable } from '@/components/promote/compare-table'
import { ScopeForm, type ScopeRow } from '@/components/promote/scope-form'
import { useBreadcrumb } from '@/components/shell/use-shell-slots'
import { MAX_SCOPE_ENTRIES } from '@/lib/copy'
import { JUST_NOW, relativeTime } from '@/lib/relative-time'

const shell = getRouteApi('/_app/p/$project')

/**
 * The whole setup, in the address (§9.2).
 *
 * `from` and `scope` beside the shell's own `env`, which is the *target*: a
 * compare is then a link somebody can send, and the screen has no hidden state
 * that would make two people looking at the same URL disagree about what was
 * compared.
 *
 * Both are read leniently, for the reason the media route reads `?asset=`
 * leniently: a hand-edited address is a bad link rather than a broken
 * application, and throwing here would put "Something went wrong" over a screen
 * whose own empty state already says what to do. The router's search parser
 * decodes anything JSON-shaped before this runs, so `?scope=` arrives as an
 * array and anything else is dropped.
 */
const search = z.object({
  from: z
    .custom<string | undefined>()
    .optional()
    .transform((key) => (typeof key === 'string' && key !== '' ? key : undefined)),
  scope: z
    .array(z.object({ prefix: z.string(), locales: z.array(z.string()).optional() }))
    .max(MAX_SCOPE_ENTRIES)
    .optional()
    .catch(undefined),
})

export const Route = createFileRoute('/_app/p/$project/promote')({
  validateSearch: search,
  component: PromotePage,
})

/**
 * Moving content from one environment into another (§9.1).
 *
 * Its own route rather than a panel under Settings: the settings column is
 * 48rem wide and a results table with a side-by-side diff is not.
 *
 * Every role gets this screen, because every role may compare. What a viewer
 * does not get is the footer that promotes, which is Task 10's — here the
 * screen renders the same for everybody and the API is the authority.
 */
function PromotePage() {
  const { project, environments, env } = shell.useLoaderData()
  const { from: askedFrom, scope: askedScope } = Route.useSearch()
  const navigate = useNavigate()

  const to = env.key
  const from = resolveFrom(askedFrom, to, environments)
  const locales = project.locales

  // The folders are a draft until Compare is pressed; the address holds what a
  // compare was actually run with. Seeded from the address, so a link that
  // named a scope opens with that scope in the form.
  const [rows, setRows] = useState<ScopeRow[]>(() => rowsOf(askedScope, locales))
  // What the last compare was refused with, placed under the input it names.
  const [fields, setFields] = useState<Record<string, string>>({})
  // The setup a report is *of*, which is only ever set by pressing Compare or
  // by arriving at an address that already named a scope. Changing a select
  // moves the address without running anything: a compare costs both
  // environments a walk, and nobody asked for it yet.
  const [request, setRequest] = useState<CompareInput | null>(
    askedScope === undefined || from === null ? null : { from, scope: askedScope },
  )
  const [selection, setSelection] = useState<Set<string>>(new Set())

  const report = useCompare(project.slug, to, request)
  useBreadcrumb([{ label: 'Promote' }])

  // The API's own sentences, kept until the next attempt: a 422 about
  // `scope.0.prefix` belongs under that row's input rather than in a banner
  // over a table that is still showing the last good report.
  if (report.state === 'error' && isApiError(report.error) && report.error.hasFieldErrors) {
    if (JSON.stringify(report.error.fields) !== JSON.stringify(fields)) {
      setFields(report.error.fields)
    }
  }

  const compare = () => {
    setFields({})
    setSelection(new Set())
    const scope = rows.map(entryOf(locales))
    void navigate({
      to: '.',
      search: (was) => ({ ...was, from: from ?? undefined, scope }),
      replace: true,
    })
    setRequest({ from: from ?? '', scope })
  }

  // The rows a filter is hiding are still rows somebody selected, so nothing
  // here prunes the selection — but a row that has left the report entirely
  // has, which is what a re-compare clears it for.
  const addToScope = (folders: string[]) => {
    const already = new Set(rows.map((row) => row.prefix))
    const added = folders
      .filter((folder) => !already.has(folder))
      .filter((folder, index, all) => all.indexOf(folder) === index)
      .map((prefix) => ({ prefix, locales }))
    if (added.length === 0) return
    setRows([...rows, ...added].slice(0, MAX_SCOPE_ENTRIES))
  }

  return (
    <div className="mx-auto flex min-h-full w-full max-w-6xl flex-col gap-6">
      <div>
        <h1 className="font-heading text-2xl font-semibold">Promote</h1>
        <p className="text-sm text-muted-foreground">
          Compare two of this project’s environments, and move documents from one into the other.
        </p>
      </div>

      <ScopeForm
        environments={environments}
        from={from ?? ''}
        to={to}
        locales={locales}
        rows={rows}
        fields={fields}
        pending={report.state === 'pending'}
        onFrom={(key) => {
          void navigate({ to: '.', search: (was) => ({ ...was, from: key }), replace: true })
        }}
        onTo={(key) => {
          // The To select *is* the environment switcher (§9.1), so it moves
          // `?env=` and the whole shell with it.
          void navigate({ to: '.', search: (was) => ({ ...was, env: key }) })
        }}
        onRows={setRows}
        onCompare={compare}
      />

      <CompareTable
        slug={project.slug}
        from={from ?? ''}
        to={to}
        items={report.items}
        summary={report.summary}
        state={report.state}
        error={report.error}
        onRetry={report.refetch}
        draining={report.draining}
        loaded={report.loaded}
        total={report.total}
        comparedWhen={
          report.comparedAt === null
            ? JUST_NOW
            : relativeTime(new Date(report.comparedAt).toISOString())
        }
        selection={selection}
        onSelection={setSelection}
        onAddToScope={addToScope}
      />
    </div>
  )
}

/**
 * The source, which is never the target.
 *
 * The project's default environment unless that is the target, and then the
 * first other one (§9.2). `null` for a project with one environment, where
 * there is nothing to compare with and the form says so by having no options.
 */
function resolveFrom(
  asked: string | undefined,
  to: string,
  environments: { key: string; isDefault: boolean }[],
): string | null {
  const others = environments.filter((environment) => environment.key !== to)
  if (asked !== undefined && others.some((environment) => environment.key === asked)) return asked
  return (others.find((environment) => environment.isDefault) ?? others[0])?.key ?? null
}

/** The form's rows from the address's scope, or the one empty row a form starts with. */
function rowsOf(scope: ScopeEntry[] | undefined, locales: string[]): ScopeRow[] {
  if (scope === undefined || scope.length === 0) return [{ prefix: '', locales }]
  return scope.map((entry) => ({ prefix: entry.prefix, locales: entry.locales ?? locales }))
}

/**
 * One row as the API takes it: every locale checked means "all of them", which
 * is said by leaving `locales` out rather than by listing the project's own —
 * a scope that named them would go stale the moment a locale was added.
 */
function entryOf(locales: string[]) {
  return (row: ScopeRow): ScopeEntry =>
    row.locales.length === locales.length
      ? { prefix: row.prefix }
      : { prefix: row.prefix, locales: row.locales }
}
