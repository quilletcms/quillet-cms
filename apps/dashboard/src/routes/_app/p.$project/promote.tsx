import { useState } from 'react'
import { createFileRoute, getRouteApi, useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { isApiError } from '@/api/errors'
import { useMyRole } from '@/api/hooks/members'
import {
  useCompare,
  usePromotionRun,
  type CompareInput,
  type PromotionRun,
  type ScopeEntry,
} from '@/api/hooks/promotion'
import { PageHeader } from '@/components/page-header'
import { CompareTable, rowId, type RowMark } from '@/components/promote/compare-table'
import { PromoteDialog } from '@/components/promote/promote-dialog'
import { PromoteFooter } from '@/components/promote/promote-footer'
import { PromoteRefusals } from '@/components/promote/promote-refusals'
import { PromoteResults } from '@/components/promote/promote-results'
import { RecentPromotions } from '@/components/promote/recent-promotions'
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
 * Every role gets this screen, because every role may compare. A known viewer
 * gets one sentence in place of the footer that promotes; a role nobody could
 * work out keeps the footer, and the API is the authority either way.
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
  /**
   * The last setup that actually produced a report.
   *
   * A refused setup is one the screen never showed, so it must not take the
   * report that *is* on screen down with it: a 422 about `scope.0.prefix` is a
   * statement about an input, not about the comparison somebody is in the
   * middle of reading (§9.2). `null` until a compare has answered, which is
   * what the name would otherwise be lying about.
   */
  const [lastGood, setLastGood] = useState<CompareInput | null>(null)
  const [selection, setSelection] = useState<Set<string>>(new Set())
  // Whether the promoted versions go live in the same step (§9.5).
  const [publish, setPublish] = useState(false)
  const [confirming, setConfirming] = useState(false)
  /**
   * The target heads a refused report was built on, kept so a fresh comparison
   * can be diffed against it (§9.6).
   *
   * Derived rather than applied: "re-apply the selection to the rows whose
   * `targetHash` is unchanged" is a statement about two reports, and pruning
   * the selection in an effect when the second one lands would be `setState`
   * inside an effect — which this repo refuses, and which would also have to
   * decide what to do while the refetch is still in flight. Held as the *old*
   * hashes instead, the answer falls out of a render: a row is still selected
   * while it still hashes the way it did.
   */
  const [comparedHashes, setComparedHashes] = useState<Map<string, string | null> | null>(null)
  /**
   * When the report a finished run was made against was last answered, or
   * `null` while no re-compare has been asked for (§9.5).
   *
   * Pressing "Compare again" does not wipe what the run did. The results and
   * the "Stopped at chunk N of M" banner are the only record that two of three
   * transactions committed, and throwing it away the instant somebody asks for
   * a fresh comparison would take it off the screen before there is anything
   * to replace it with. So the run stays until the new report actually lands,
   * which is when `comparedAt` moves.
   */
  const [staleSince, setStaleSince] = useState<number | null>(null)

  const report = useCompare(project.slug, to, request)
  const run = usePromotionRun(project.slug, to)
  const { role } = useMyRole(project.slug)
  useBreadcrumb([{ label: 'Promote' }])

  if (report.state === 'ready' && lastGood !== request) setLastGood(request)

  // The API's own sentences, kept until the next attempt: a 422 about
  // `scope.0.prefix` belongs under that row's input rather than in a banner
  // over a table that is still showing the last good report.
  //
  // And the request goes back with them. A refusal the form can *place* leaves
  // the screen showing the last report it had — the table, its filters and its
  // summary — because the alternative is that correcting a typo costs somebody
  // the comparison they were reading, and the sentence telling them what to fix
  // is already under the input that caused it. A refusal with nothing to place
  // it on (`_form`, a 429, a 500) is about the comparison itself and does
  // replace it, which is what `ErrorState` is for.
  if (report.state === 'error' && isApiError(report.error) && placeable(report.error.fields)) {
    if (JSON.stringify(report.error.fields) !== JSON.stringify(fields)) {
      setFields(report.error.fields)
    }
    if (request !== lastGood) setRequest(lastGood)
  }

  const compare = () => {
    setFields({})
    setSelection(new Set())
    setComparedHashes(null)
    setStaleSince(null)
    run.reset()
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

  /**
   * The run as the screen reads it: the one that is still about this report.
   *
   * A run whose report has since been replaced is history — its banners are
   * about heads that have moved and its row marks point at rows that may not
   * exist any more — so it stops being drawn the moment the fresh report
   * lands, and not before.
   */
  const showing = run.state === 'idle' || replaced(report.comparedAt, staleSince) ? null : run
  const marks = showing === null ? new Map<string, RowMark>() : marksOf(showing)

  /**
   * A fresh comparison, with the selection carried across it (§9.6).
   *
   * The hashes of the report being replaced are remembered first, so the rows
   * that moved under it drop out of the selection as soon as the new report
   * lands and the rest stay ticked. What the run already did stays on screen
   * until then.
   */
  const compareAgain = () => {
    setComparedHashes(new Map(report.items.map((item) => [rowId(item), item.targetHash])))
    setStaleSince(report.comparedAt)
    report.refetch()
  }

  /** The selection as the screen acts on it: minus whatever moved under it. */
  const kept =
    comparedHashes === null
      ? selection
      : new Set(
          [...selection].filter((id) => {
            const was = comparedHashes.get(id)
            const item = report.items.find((row) => rowId(row) === id)
            // A row that has left the report entirely is not a row anybody can
            // still be promoting; one this screen never compared is left alone.
            if (item === undefined) return was === undefined
            return was === undefined || was === item.targetHash
          }),
        )

  // The rows the screen is actually acting on, in the report's own order —
  // which is the order the chunks go out in (§9.5). Read off `kept` rather
  // than off `selection`, so the footer's count, the dialog's sentences and
  // the entries that go to the API are three views of one set.
  const selected = report.items.filter((item) => kept.has(rowId(item)))

  const takeOver = (next: Set<string>) => {
    // An explicit click is the person taking the selection back, so nothing
    // prunes it from here on.
    setComparedHashes(null)
    setSelection(next)
  }

  const running = showing?.state === 'running' || showing?.state === 'done'
  /**
   * Whether the selection footer is up, and whether its button is the step
   * that moves the work forward (spec §5.6).
   *
   * Only once a comparison has been asked for: before one there is nothing to
   * select, and a "Promote 0 documents" under the empty state would be a
   * second violet button offering nothing. While it is up and can promote,
   * Compare steps down to outline and the footer's button is the one violet
   * on the screen; a viewer's footer is a sentence, so Compare keeps it.
   * While a promotion is running nothing on the screen is the next step —
   * the run is — so Compare does not take the violet back until it ends.
   */
  const footer = request !== null && !running
  const footerActs = footer && role !== 'viewer'
  const comparePrimary = !footerActs && showing?.state !== 'running'

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      <PageHeader
        title="Promote"
        description="Compare two environments, then move the documents you choose from one into the other."
      />

      <ScopeForm
        environments={environments}
        from={from ?? ''}
        to={to}
        locales={locales}
        rows={rows}
        fields={fields}
        pending={report.state === 'pending'}
        primary={comparePrimary}
        onFrom={(key) => {
          void navigate({ to: '.', search: (was) => ({ ...was, from: key }), replace: true })
        }}
        onTo={(key) => {
          // The To select *is* the environment switcher (§9.1), so it moves
          // `?env=` and the whole shell with it.
          void navigate({ to: '.', search: (was) => ({ ...was, env: key }) })
        }}
        onSwap={() => {
          // One navigation for both, so the shell's environment and `?from=`
          // never disagree halfway through.
          if (from === null) return
          void navigate({ to: '.', search: (was) => ({ ...was, env: from, from: to }) })
        }}
        onRows={setRows}
        onCompare={compare}
      />

      {/* The comparison and its footer, in a box of their own (spec §5.6). The
          footer is sticky inside this section and not the page, so it stops
          at the section's end: scrolled to the last row it sits in the flow
          under it, and it never rides over Recent promotions below. The
          rows keep a bottom scroll margin the height of the footer, so a row
          reached with Tab is scrolled out from under it, not behind it. */}
      <section className="flex flex-col gap-6 [&_tbody_*]:scroll-mb-40 max-sm:[&_tbody_*]:scroll-mb-64">
        <PromoteRefusals
          slug={project.slug}
          to={to}
          error={showing?.state === 'refused' ? showing.error : null}
          onCompareAgain={compareAgain}
          onDeselect={(keys) => {
            const drop = new Set(keys)
            takeOver(new Set([...kept].filter((id) => !drop.has(id.slice(0, id.lastIndexOf('@'))))))
            run.reset()
          }}
          onRetry={() => {
            run.reset()
            setConfirming(true)
          }}
        />

        {showing === null ? null : (
          <PromoteResults
            run={showing}
            to={to}
            onCompareAgain={() => {
              setSelection(new Set())
              setComparedHashes(null)
              setStaleSince(report.comparedAt)
              report.refetch()
            }}
          />
        )}

        {running ? null : (
          <>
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
              selection={kept}
              onSelection={takeOver}
              onAddToScope={addToScope}
              marks={marks}
            />

            {footer ? (
              <PromoteFooter
                to={to}
                count={selected.length}
                publish={publish}
                onPublish={setPublish}
                onClear={() => takeOver(new Set())}
                role={role}
                onPromote={() => setConfirming(true)}
              />
            ) : null}
          </>
        )}
      </section>

      <RecentPromotions slug={project.slug} to={to} toName={env.name} />

      <PromoteDialog
        open={confirming}
        onOpenChange={setConfirming}
        from={from ?? ''}
        to={to}
        selected={selected}
        publish={publish}
        onConfirm={(message) => {
          // Closed as the run starts, not when it ends: the progress and the
          // result list are the screen behind this dialog, and a modal over
          // them is `aria-hidden` on everything it covers.
          setConfirming(false)
          setStaleSince(null)
          void run.run({
            from: from ?? '',
            entries: selected.map((item) => ({
              key: item.key,
              locale: item.locale,
              baseHash: item.targetHash,
            })),
            publish,
            message,
            defaultLocale: project.defaultLocale,
          })
        }}
      />
    </div>
  )
}

/**
 * Whether the report a run was made against has been answered again since.
 *
 * `null` for a screen nobody has asked to re-compare, which is every screen
 * until somebody presses the button.
 */
function replaced(comparedAt: number | null, staleSince: number | null): boolean {
  return staleSince !== null && comparedAt !== staleSince
}

/**
 * What a refusal said about particular rows, by `rowId` (§9.6).
 *
 * The two refusals that are about entries rather than about the call: a stale
 * base names every row that moved, and a 422 keys each sentence by the entry's
 * position **in its own chunk** — which is why the run keeps the entries of the
 * chunk that refused. Without them `entries.3` is a number with nothing to
 * point at.
 */
function marksOf(run: PromotionRun): Map<string, RowMark> {
  const marks = new Map<string, RowMark>()
  if (run.state !== 'refused' || !isApiError(run.error)) return marks

  for (const conflict of run.error.conflicts) {
    marks.set(`${conflict.key}@${conflict.locale}`, { movedTo: conflict.remoteVersion })
  }

  if (run.error.status === 422) {
    for (const [path, message] of Object.entries(run.error.fields)) {
      const at = /^entries\.(\d+)\.(.+)$/.exec(path)
      if (at === null) continue
      const entry = run.refusedEntries[Number(at[1])]
      if (entry === undefined) continue
      // The `entries.N.` is dropped: the row it lands on says which entry it
      // is, and the part that is worth showing is the field inside the body.
      marks.set(`${entry.key}@${entry.locale}`, { refusal: { path: at[2], message } })
    }
  }

  return marks
}

/**
 * Whether a 422 has anything a form can put under an input.
 *
 * `_form` is the API's one key that is not a path into the request — a problem
 * with the body as a whole — so a refusal made only of it has nowhere to land
 * and belongs in the page's error state.
 */
function placeable(fields: Record<string, string>): boolean {
  return Object.keys(fields).some((field) => field !== '_form')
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
