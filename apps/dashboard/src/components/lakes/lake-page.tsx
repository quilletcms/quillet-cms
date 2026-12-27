import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { matchQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { MoreHorizontal } from 'lucide-react'
import { isApiError } from '@/api/errors'
import { useAccess } from '@/api/hooks/access'
import { useLakeFields, type LakeField } from '@/api/hooks/lakes'
import { useMyRole } from '@/api/hooks/members'
import { qk } from '@/api/keys'
import { usePublish, useUnpublish } from '@/api/hooks/publishing'
import { AccessDialog } from '@/components/access/access-dialog'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { ConflictRecovery } from '@/components/editor/conflict-recovery'
import { DocumentStatus } from '@/components/editor/document-status'
import { UnsavedGuard } from '@/components/editor/unsaved-guard'
import { PageHeader } from '@/components/page-header'
import { PageBarMeta, TopBarActions } from '@/components/shell/slots'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { NativeSelect } from '@/components/ui/native-select'
import { Separator } from '@/components/ui/separator'
import { HistorySheet } from '@/components/versions/history-sheet'
import { PublishControls } from '@/components/versions/publish-controls'
import { copy } from '@/lib/copy'
import { lakeKeyOf } from '@/lib/key'
import { lakeLoadSnippet, lakeNotice, MAX_LAKE_FIELDS, pathSorter, readLakeBody } from '@/lib/lakes'
import { AddCopiesDialog } from './add-copies-dialog'
import { DeleteLake } from './delete-lake'
import { EditTitleDialog } from './edit-title-dialog'
import { FieldTable, type FieldTableHandle } from './field-table'
import { UnpublishedNotice } from './unpublished-notice'
import { useLakeDraft, type DraftField } from './use-lake-draft'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']
type EnvironmentView = components['schemas']['EnvironmentView']
type ProjectView = components['schemas']['ProjectView']

/** `focusNext`'s answer when no row is left; never a row id, which is `field-<n>`. */
const ADD_COPIES = 'add-copies'

/** How long "Moved to row …" stays: news about the edit just made, not about the lake. */
const MOVED_FOR = 5000

/**
 * A failure as a sentence for the person reading it — the builder's rule: the
 * API writes its own, and anything else was written for a developer.
 */
function readMessage(error: unknown): string {
  return isApiError(error) ? error.message : copy.somethingWentWrong
}

interface LakePageProps {
  project: ProjectView
  env: EnvironmentView
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  name: string
  /** The `?locale=` the URL carries; one the project does not have is read as the default. */
  locale: string | undefined
  doc: DocumentView
  /** Re-reads the lake, after the conflict comparison saved one. */
  refetch: () => Promise<unknown>
}

/**
 * One data lake (design §8.2): its fields in a table sorted by path, edited in
 * a local draft until Save, with the document editor's history, publish
 * controls, conflict handling and unsaved-changes guard over it — a lake is a
 * document, so those are the editor's own components rather than copies of
 * them.
 *
 * Mounted keyed by environment and name (`lakes/$name.tsx`), so switching
 * either is a new draft from that environment's read: an edit made on staging
 * can never be saved into main (Review Focus 5).
 */
export function LakePage({ project, env, urlEnv, name, locale, doc, refetch }: LakePageProps) {
  const navigate = useNavigate()
  const draft = useLakeDraft(project.slug, env.key, doc)
  const fields = useLakeFields(project.slug, env.key, name)
  const publish = usePublish(project.slug, env.key)
  const unpublish = useUnpublish(project.slug, env.key)
  const [comparing, setComparing] = useState(false)
  const [confirmReload, setConfirmReload] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [titling, setTitling] = useState(false)
  const [adding, setAdding] = useState(false)
  const [limiting, setLimiting] = useState(false)
  // Who reads this lake is the project's, not the environment's; everybody may
  // see it, and only an owner is offered the change.
  const { role } = useMyRole(project.slug)
  const access = useAccess(project.slug)
  const limit = access.data?.limits.find((one) => one.kind === 'lake' && one.path === name)
  const localeId = useId()
  const saveHintId = useId()
  const fullHintId = useId()
  const titleHintId = useId()
  const actionsTrigger = useRef<HTMLButtonElement>(null)
  const addCopiesButton = useRef<HTMLButtonElement>(null)
  const table = useRef<FieldTableHandle>(null)

  /**
   * The row whose path is being typed, and the path it had when the typing
   * began (spec §6.1). It is drawn where that path sorts until the edit is
   * committed — focus leaves the input, or Enter — so the row a person is
   * typing in never jumps away from them a keystroke at a time.
   */
  const [held, setHeld] = useState<{ id: string; name: string } | null>(null)
  // One sorter for the page's life, which remembers its last order: while a
  // path is typed the order cannot change, and 10 000 rows are not sorted
  // again on every keystroke.
  const [sortRows] = useState(() => pathSorter<DraftField>())
  const rows = useMemo(() => sortRows(draft.fields, held), [sortRows, draft.fields, held])

  /**
   * Where focus goes once the rows are drawn again, a row id or `ADD_COPIES`.
   *
   * After a removal: the menu it was removed from went with the row, and a
   * keyboard user would land on `<body>`. The next row's path in the order
   * drawn, or the previous one's for the last row, or Add copies when no row
   * is left — which is still there when the table itself is not.
   *
   * After Enter: the row that moved, moved with its input, and a DOM move
   * does not keep focus where it was.
   */
  const focusNext = useRef<string | null>(null)
  useEffect(() => {
    const target = focusNext.current
    if (target === null) return
    focusNext.current = null
    // A row through the table, which draws it first if it is out of view.
    if (target === ADD_COPIES) addCopiesButton.current?.focus()
    else table.current?.focusRow(target)
  }, [rows])

  /**
   * A Save refused for a path — by the browser's check, or by the API under
   * particular rows — takes the person to the first row in the order drawn
   * that says why: in a lake of thousands it may be far out of view. Counted
   * rather than flagged, so a second refusal for the same row goes there again.
   */
  const [refusedAt, setRefusedAt] = useState(0)
  const revealed = useRef(0)
  useEffect(() => {
    if (refusedAt === revealed.current) return
    revealed.current = refusedAt
    const first = rows.find((row) => draft.problems.has(row.id))
    if (first !== undefined) table.current?.focusRow(first.id)
  }, [refusedAt, rows, draft.problems])

  const rename = (id: string, name: string) => {
    if (held?.id !== id) {
      const before = draft.fields.find((field) => field.id === id)
      if (before !== undefined) setHeld({ id, name: before.name })
    }
    draft.rename(id, name)
  }
  /**
   * Where a row went that moved when focus left it — a Tab on, a click away —
   * said in the status line rather than by taking focus after it: the person
   * has gone on to something else, and the row may now be thousands of rows
   * from what they see. Enter takes focus with the row, which says it.
   */
  const [moved, setMoved] = useState('')
  useEffect(() => {
    if (moved === '') return
    const timer = setTimeout(() => setMoved(''), MOVED_FOR)
    return () => clearTimeout(timer)
  }, [moved])

  const commit = (id: string, how: 'blur' | 'enter') => {
    // Nothing held, nothing moves, and no redraw to hand focus on after.
    if (held?.id !== id) return
    if (how === 'enter') focusNext.current = id
    else {
      // The order the next render draws, asked for now: the sorter keeps it,
      // so that render does not sort again.
      const to = sortRows(draft.fields, null).findIndex((row) => row.id === id)
      const from = rows.findIndex((row) => row.id === id)
      // Its row in the table's count, the header being row 1, as a screen
      // reader names it.
      if (to !== from) setMoved(copy.lakes.movedToRow(to + 2))
    }
    setHeld(null)
  }
  const removeField = (id: string) => {
    const at = rows.findIndex((field) => field.id === id)
    const next = rows[at + 1] ?? rows[at - 1]
    focusNext.current = next === undefined ? ADD_COPIES : next.id
    draft.remove(id)
  }

  const shown =
    locale !== undefined && project.locales.includes(locale) ? locale : project.defaultLocale
  const targets = useMemo(() => [{ key: doc.key, locale: doc.locale }], [doc.key, doc.locale])

  const info = useMemo(() => {
    if (fields.data === undefined) return null
    const byKey = new Map<string, LakeField>()
    for (const field of fields.data.fields) byKey.set(field.key, field)
    return byKey
  }, [fields.data])

  /**
   * What the publish confirmation says first (§5.4), decided once by
   * `lakeNotice` and passed only when there is something to say, so a lake
   * with every copy live gets the document editor's dialog with no empty box
   * in it. Read off the saved version, which is the one a publish sends:
   * Publish is not offered over unsaved edits.
   */
  const notice = useMemo(
    () => lakeNotice(fields.data?.fields, fields.isError, project.defaultLocale, project.locales),
    [fields.data, fields.isError, project.defaultLocale, project.locales],
  )
  const publishNotice =
    notice === null ? undefined : (
      <UnpublishedNotice notice={notice} defaultLocale={project.defaultLocale} />
    )

  /**
   * The notice as fresh as the summary beside it. The confirmation asks the
   * API what a publish changes each time it opens, so the fields are asked
   * again at that moment: a copy somebody published in another tab since this
   * page loaded is then no longer listed. Heard from the query cache — the
   * summary's fetch starting — rather than told by `PublishControls`, which
   * says nothing to its callers about the dialog opening, and whose other
   * callers have no notice to refresh. A cache event rather than
   * `useIsFetching`: a summary that answers inside one notification batch is
   * a fetch that count never sees.
   */
  const queryClient = useQueryClient()
  const { refetch: refetchFields } = fields
  useEffect(() => {
    const queryKey = qk.publishImpact(project.slug, env.key, doc.key, doc.locale)
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'fetch') return
      if (matchQuery({ queryKey, exact: true }, event.query)) void refetchFields()
    })
  }, [queryClient, project.slug, env.key, doc.key, doc.locale, refetchFields])

  /**
   * Which addresses keep the draft on screen: a locale switch is a view of
   * this lake, while a past version, or the same lake in another environment,
   * is leaving it. Stable for the page's life — the page is remounted when
   * `?env=` changes.
   */
  const keepsDraft = useCallback(
    (search: Record<string, unknown>) => search.version === undefined && search.env === urlEnv,
    [urlEnv],
  )

  // The saved version, not the draft: removing every row is an edit to save,
  // and only a lake with nothing saved is one still to be started.
  const savedEmpty = useMemo(() => readLakeBody(doc.content).length === 0, [doc.content])

  const resolving = comparing && draft.conflict
  const named = draft.problems.size === 0
  const savable = draft.dirty && named && !draft.saving && !resolving

  const save = (
    <>
      {/* `aria-disabled` rather than `disabled`, the editor's trade: a
          keyboard user can land on Save and hear why it does nothing. */}
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-disabled={!savable || undefined}
        aria-describedby={named ? undefined : saveHintId}
        title={named ? undefined : copy.lakes.fixNamesFirst}
        className="aria-disabled:opacity-70"
        onClick={() => {
          if (!named) setRefusedAt((n) => n + 1)
          else if (savable)
            void draft.save().then((refused) => {
              if (refused) setRefusedAt((n) => n + 1)
            })
        }}
      >
        Save
      </Button>
      {named ? null : (
        <span id={saveHintId} className="sr-only">
          {copy.lakes.fixNamesFirst}
        </span>
      )}
    </>
  )

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-8">
      <PageBarMeta>
        <DocumentStatus version={doc.version} publishedVersion={doc.publishedVersion} />
      </PageBarMeta>
      <TopBarActions>
        <HistorySheet
          slug={project.slug}
          env={env.key}
          documentKey={doc.key}
          locale={doc.locale}
          quiet
        />
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button
              ref={actionsTrigger}
              variant="ghost"
              size="icon-sm"
              aria-label={copy.lakes.lakeActions}
            >
              <MoreHorizontal aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {/* `aria-disabled` and a reason, the preview menu's trade: the
                title's write carries the lake as saved, so over a field edit
                it would either send that edit or quietly drop it. Reachable,
                the item refuses and the menu stays open on why. */}
            <DropdownMenuItem
              aria-disabled={draft.dirty || undefined}
              aria-describedby={draft.dirty ? titleHintId : undefined}
              className="aria-disabled:cursor-not-allowed aria-disabled:opacity-70"
              onSelect={(event) => {
                if (draft.dirty) {
                  event.preventDefault()
                  return
                }
                setTitling(true)
              }}
            >
              {copy.lakes.editTitle}
            </DropdownMenuItem>
            {draft.dirty ? (
              <div id={titleHintId} className="px-1.5 pt-0.5 pb-1 text-xs text-muted-foreground">
                {copy.lakes.editTitleBlocked}
              </div>
            ) : null}
            {role === 'owner' ? (
              <DropdownMenuItem onSelect={() => setLimiting(true)}>
                {copy.access.menuItem}
              </DropdownMenuItem>
            ) : null}
            <DropdownMenuItem variant="destructive" onSelect={() => setDeleting(true)}>
              {copy.lakes.deleteLake}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <PublishControls
          slug={project.slug}
          env={env.key}
          document={doc}
          dirty={draft.dirty}
          defaultLocale={project.defaultLocale}
          // Said on the bar's left instead, by `DocumentStatus`.
          status={false}
          onPublish={async (version) => {
            await publish.mutateAsync([{ key: doc.key, locale: doc.locale, version }])
          }}
          onUnpublish={async () => {
            await unpublish.mutateAsync(targets)
          }}
          publishError={publish.error === null ? null : readMessage(publish.error)}
          publishErrorCode={isApiError(publish.error) ? publish.error.code : null}
          onPublishClosed={publish.reset}
          unpublishError={unpublish.error === null ? null : readMessage(unpublish.error)}
          onUnpublishClosed={unpublish.reset}
          publishTitle={copy.lakes.publishTitle}
          unpublishTitle={copy.lakes.unpublishTitle}
          unpublishDescription={copy.lakes.unpublishDescription}
          publishNotice={publishNotice}
          // A lake lives in the default locale only: the API counts every
          // other locale as served by fallback, which for a lake is not news.
          publishFallbacks={false}
        >
          <Separator orientation="vertical" className="h-6 w-px" />
          {save}
        </PublishControls>
      </TopBarActions>

      <UnsavedGuard
        dirty={draft.dirty}
        what="content"
        target={lakeKeyOf(name)}
        keepsDraft={keepsDraft}
        noun={copy.lakes.noun}
      />

      <DeleteLake
        slug={project.slug}
        env={env.key}
        name={name}
        open={deleting}
        onOpenChange={setDeleting}
        onDeleted={() =>
          void navigate({
            to: '/p/$project/lakes',
            params: { project: project.slug },
            search: { env: urlEnv },
            // The lake is gone, and with it anything there was to save.
            ignoreBlocker: true,
          })
        }
      />

      <EditTitleDialog
        open={titling}
        onOpenChange={setTitling}
        title={doc.title}
        onSave={draft.saveTitle}
        returnFocus={actionsTrigger}
      />

      <AccessDialog
        slug={project.slug}
        kind="lake"
        path={name}
        open={limiting}
        onOpenChange={setLimiting}
        returnFocus={actionsTrigger}
      />

      <AddCopiesDialog
        slug={project.slug}
        env={env.key}
        defaultLocale={project.defaultLocale}
        fields={draft.fields}
        open={adding}
        onOpenChange={setAdding}
        onAdd={draft.add}
      />

      <PageHeader
        title={name}
        description={doc.title ?? undefined}
        badge={
          // A failed read says so: no badge would read as a public lake.
          access.isError && access.data === undefined ? (
            <Badge variant="outline">{copy.access.lakeAccessFailed}</Badge>
          ) : limit === undefined ? undefined : (
            <Badge variant="secondary">
              {limit.groups.length === 0
                ? copy.access.lakeLimitedToNone
                : copy.access.lakeLimitedTo(limit.groups)}
            </Badge>
          )
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <label htmlFor={localeId} className="text-sm font-medium">
            {copy.lakes.locale}
          </label>
          <NativeSelect
            id={localeId}
            value={shown}
            onChange={(event) =>
              void navigate({
                to: '.',
                search: (previous) => ({ ...previous, locale: event.target.value }),
                replace: true,
              })
            }
          >
            {project.locales.map((code) => (
              <option key={code} value={code}>
                {code}
              </option>
            ))}
          </NativeSelect>
        </div>
        {/* Always there, empty or not, so what is put in it is announced; between
            the two controls, where it shifts nothing. A live region without
            the `status` role, which is the Saved banner's to have. */}
        <p aria-live="polite" className="text-xs text-muted-foreground">
          {moved}
        </p>
        {/* `aria-disabled` for Save's reason: a full lake's button is still
            there to land on, and says why it does nothing. */}
        <Button
          ref={addCopiesButton}
          type="button"
          variant="outline"
          size="sm"
          aria-disabled={draft.full || undefined}
          aria-describedby={draft.full ? fullHintId : undefined}
          title={draft.full ? copy.lakes.tooManyFields(MAX_LAKE_FIELDS) : undefined}
          className="aria-disabled:opacity-70"
          onClick={() => {
            if (!draft.full) setAdding(true)
          }}
        >
          {copy.lakes.addCopies}
        </Button>
        {draft.full ? (
          <span id={fullHintId} className="sr-only">
            {copy.lakes.tooManyFields(MAX_LAKE_FIELDS)}
          </span>
        ) : null}
      </div>

      {draft.conflict ? (
        <Banner
          tone="error"
          title={copy.lakes.conflictTitle}
          // Comparing keeps both sides, reloading keeps theirs — and with
          // anything unsaved, reloading asks first (spec §9.2).
          action={
            <>
              <Button variant="outline" size="sm" onClick={() => setComparing(true)}>
                Compare and resolve
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => (draft.dirty ? setConfirmReload(true) : void draft.reload())}
              >
                Reload
              </Button>
            </>
          }
        >
          {copy.lakes.conflictBody}
        </Banner>
      ) : null}

      <ConfirmDialog
        open={confirmReload}
        onOpenChange={setConfirmReload}
        title={copy.lakes.discardTitle}
        target={doc.key}
        description={copy.lakes.discardDescription}
        confirmLabel="Discard and reload"
        destructive
        onConfirm={() => draft.reload()}
      />

      {/* The editor's: news, not a place — announced by the banner's live
          region, with focus left wherever the save was asked for. */}
      {draft.saved ? <Banner tone="success">{copy.lakes.saved}</Banner> : null}

      {draft.refusal === null ? null : (
        <Banner
          tone="error"
          title={draft.refusalOf === 'reload' ? copy.lakes.couldNotReload : copy.lakes.couldNotSave}
        >
          {draft.refusal}
        </Banner>
      )}

      {resolving ? (
        <ConflictRecovery
          slug={project.slug}
          env={env.key}
          document={doc}
          draft={draft.serialized}
          baseline={draft.baseline}
          conflictMetadata={null}
          onResolved={(saved) => {
            draft.resolved(saved)
            setComparing(false)
            void refetch()
          }}
          onCancel={() => setComparing(false)}
        />
      ) : draft.fields.length === 0 && savedEmpty ? (
        <EmptyState
          title={copy.lakes.emptyLakeTitle}
          description={copy.lakes.emptyLakeDescription}
        />
      ) : (
        <>
          {/* Every row removed from a lake that still has fields saved: Save
              is live, so this is a change to make, not a lake to start. */}
          {draft.fields.length === 0 ? (
            <p className="text-sm text-muted-foreground">{copy.lakes.allRemoved}</p>
          ) : null}
          <FieldTable
            ref={table}
            slug={project.slug}
            urlEnv={urlEnv}
            locales={project.locales}
            defaultLocale={project.defaultLocale}
            locale={shown}
            fields={rows}
            info={info}
            infoError={fields.error}
            onRetry={() => void fields.refetch()}
            problems={draft.problems}
            onRename={rename}
            onCommit={commit}
            onRemove={removeField}
          />
        </>
      )}

      <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
        <span className="font-medium">{copy.lakes.howToLoad}:</span>
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
          {lakeLoadSnippet(name, shown)}
        </code>
      </p>
    </div>
  )
}
