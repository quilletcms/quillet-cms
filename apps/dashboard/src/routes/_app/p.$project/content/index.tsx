import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { createFileRoute, getRouteApi, useNavigate } from '@tanstack/react-router'
import { ArrowDownWideNarrow, ArrowUpNarrowWide } from 'lucide-react'
import { useAllDocuments, useFolderMeta } from '@/api/hooks/documents'
import { useMyRole } from '@/api/hooks/members'
import { useSchemas } from '@/api/hooks/schemas'
import { useWorkQueue } from '@/api/hooks/work-queue'
import { NewDocumentDialog } from '@/components/docs/new-document-dialog'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { isReservedFolder, prefixSegments } from '@/lib/tree'
import { folderOf } from '@/lib/key'
import { EmptyState } from '@/components/states/empty-state'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/page-header'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { ContentTable } from '@/components/content/content-table'
import { ProjectReady, useProjectCreated } from '@/components/content/project-ready'
import { StartHere } from '@/components/content/start-here'
import { QueueTable } from '@/components/content/queue-table'
import { ViewSelect } from '@/components/content/view-select'
import { indexSearchSchema, rememberIndexAddress } from '@/lib/index-address'
import { VIEW_LABEL, VIEW_NOTHING, type WorkQueueView } from '@/lib/work-queue-view'
import { NativeSelect } from '@/components/ui/native-select'
import {
  contentRows,
  DEFAULT_DIR,
  DEFAULT_SORT,
  narrow,
  order,
  SORT_LABEL,
  SORTS,
  STATE_FOR,
  STATUS_FILTERS,
  type SortDir,
  type SortKey,
  type StatusFilter,
} from '@/components/content/content-rows'
import { CONTENT_STATE_LABEL } from '@/components/content/content-status-state'
import { KIND_LABEL, KINDS, pageNamesOf, type ContentKind } from '@/lib/content-kind'

const shell = getRouteApi('/_app/p/$project')
const docs = getRouteApi('/_app/p/$project/content')

/**
 * What the index is showing, all of it optional and all of it linkable (§5.4).
 *
 * On this route rather than the layout: the tree's `?prefix=` belongs to
 * every screen under `/content`, and these belong to the one screen that has a
 * search box and a View. Declared in `lib/index-address.ts` because the editor
 * recalls the same address to offer a way back to the list, and two spellings
 * of one contract is how a remembered filter becomes one the route refuses.
 */
export const Route = createFileRoute('/_app/p/$project/content/')({
  validateSearch: indexSearchSchema,
  component: ContentRoot,
})

/**
 * The root is the index; a folder is its summary (§5).
 *
 * Two screens under one route because they answer the same question at two
 * scopes: standing nowhere in particular, everything the environment holds;
 * standing in a folder, what that folder is for and how much is in it.
 */
function ContentRoot() {
  const { prefix = '' } = docs.useSearch()
  const { view } = Route.useSearch()
  useRememberedAddress()
  // A View is a question about unfinished work, and standing in a folder
  // narrows that question rather than replacing it with the folder's summary —
  // which is what makes the folder one of the queue's three filters rather
  // than a way out of it.
  if (view !== undefined) return <QueueIndex view={view} />
  return prefix === '' ? <AllContent /> : <FolderSummary />
}

/**
 * What the content area says when no document is open: which folder is in view,
 * what it is for, and how much is in it.
 *
 * The "New" button lives here and nowhere else. It used to move into the tree's
 * empty state when a folder had nothing in it, so that exactly one of it was
 * ever drawn; the tree is several sections now and would have drawn one each, so
 * the tree gave it up and this is the one place. It is drawn whatever the
 * listing says — an empty folder is exactly when somebody wants it, and a
 * listing that failed is no reason to stop anybody writing.
 */
function FolderSummary() {
  const { project, env } = shell.useLoaderData()
  const { prefix = '', env: urlEnv } = docs.useSearch()
  const documents = useAllDocuments(project.slug, env.key, prefix)
  const folder = useFolderMeta(project.slug, env.key, prefix, project.defaultLocale)

  // Distinct keys, not rows: a document in three locales is one document, which
  // is what the tree shows and therefore what a count of it has to mean.
  //
  // And content only, for the same reason (spec §5.1): the tree no longer files
  // `_schemas/`, `_singletons/` or `_lakes/` (data lakes spec §5.3) beside
  // somebody's pages, so a count that still added them up would be counting
  // things nobody can see here.
  const count = useMemo(
    () =>
      new Set(
        documents.items
          .filter((item) => !isReservedFolder(folderOf(item.key)))
          .map((item) => item.key),
      ).size,
    [documents.items],
  )

  const here = prefixSegments(prefix).at(-1)?.name
  const title = folder.data?.title ?? here ?? 'Content'

  return (
    <div className="flex flex-col gap-6">
      {/* The folder's own title and description, as before, and the New menu
          beside them rather than under the count: a page header holds the
          page's actions (spec §3.5). The folder's path stays in the count
          below, which is where it always was. */}
      <PageHeader
        title={title}
        description={folder.data?.description ?? undefined}
        actions={
          <NewDocumentDialog
            project={project}
            env={env.key}
            urlEnv={urlEnv}
            prefix={prefix}
            defaultType={folder.data?.defaultType ?? null}
          />
        }
      />

      {documents.isPending ? (
        <LoadingState label="Loading this folder" rows={2} />
      ) : documents.isError ? (
        // The count is the whole point of this panel, and a listing that
        // failed has no count — silence would read as a folder of nothing.
        <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />
      ) : (
        <div className="rounded-xl border bg-card px-4 py-3">
          <p className="text-sm text-muted-foreground">
            <strong className="font-medium text-foreground">{count}</strong>{' '}
            {count === 1 ? 'document' : 'documents'} in{' '}
            {/* Full contrast on the chip: the muted foreground this sentence is
                written in is 4.34:1 on the muted background at this size, which
                is under the bar — the same trade `ref-picker.tsx` makes for its
                active row. */}
            <code className="rounded bg-muted px-1 py-0.5 text-xs text-foreground">
              {prefix || '/'}
            </code>
          </p>
        </div>
      )}
    </div>
  )
}

/** How many rows are drawn before "Show more" (spec §5.5). */
const PAGE = 200

/**
 * Everything the environment holds, searchable and sortable (spec §5).
 *
 * The listing is the one the tree already drains, so the rows cost nothing
 * and the narrowing is client-side. Drawing them is the expense, which is what
 * the page cap is for.
 */
/**
 * Keeps this screen's address where the editor can find it again.
 *
 * In an effect on the search values rather than in each control's handler: the
 * address also changes by a link, by the back button and by somebody editing
 * the URL, and a memory that only caught the clicks would send them back to a
 * list they were never on.
 */
function useRememberedAddress() {
  const { project, env } = shell.useLoaderData()
  const { prefix } = docs.useSearch()
  const { q, type, status, sort, dir, view, locale, schema } = Route.useSearch()
  useEffect(() => {
    rememberIndexAddress(project.slug, env.key, {
      q,
      type,
      status,
      sort,
      dir,
      view,
      locale,
      schema,
      prefix,
    })
  }, [project.slug, env.key, q, type, status, sort, dir, view, locale, schema, prefix])
}

/** Writes one search parameter, leaving `?prefix=` and `?env=` alone. */
function useSetSearch() {
  const navigate = useNavigate()
  return (next: Record<string, unknown>) =>
    void navigate({ to: '.', search: (was) => ({ ...was, ...next }), replace: true })
}

/**
 * The View control, on every variant of this screen.
 *
 * Above the branch rather than inside each half, because it is how somebody
 * gets from one to the other: a control that only existed on the screen you
 * are already on would be a door with no handle on the other side.
 */
function ViewRow({ view }: { view: WorkQueueView | undefined }) {
  const set = useSetSearch()
  return (
    <ViewSelect
      value={view}
      onChange={(next) =>
        // The filters belong to the view that was chosen, so they go with it.
        set({ view: next, locale: undefined, schema: undefined })
      }
    />
  )
}

function AllContent() {
  const { project, environments, env } = shell.useLoaderData()
  const { env: urlEnv } = docs.useSearch()
  const { q = '', type, status, sort = DEFAULT_SORT, dir = DEFAULT_DIR } = Route.useSearch()
  const set = useSetSearch()
  const documents = useAllDocuments(project.slug, env.key, '')
  const schemas = useSchemas(project.slug, env.key)
  const { role } = useMyRole(project.slug)
  const created = useProjectCreated()
  const heading = useRef<HTMLHeadingElement>(null)
  const [shown, setShown] = useState(PAGE)

  const pages = useMemo(() => pageNamesOf(schemas.data?.items ?? []), [schemas.data])
  const rows = useMemo(
    () => contentRows(documents.items, project.defaultLocale, pages, project.locales),
    [documents.items, project.defaultLocale, pages, project.locales],
  )
  // The list lags the box rather than the box lagging the typist: filtering a
  // whole environment on every keystroke is the work, and it is not urgent.
  const needle = useDeferredValue(q)
  const matches = useMemo(
    () => narrow(rows, needle, type ?? null, status ?? null),
    [rows, needle, type, status],
  )
  const ordered = useMemo(() => order(matches, sort, dir), [matches, sort, dir])
  const visible = ordered.slice(0, shown)
  // Nothing to write in yet, for somebody who could write it (spec §8).
  // Component definitions do not count: a page needs a page component first,
  // so making one is the first step rather than the end of the checklist —
  // and the ones already made are still listed under it.
  const startHere =
    !documents.isPending &&
    !documents.isError &&
    (role === 'owner' || role === 'editor') &&
    rows.every((row) => row.kind === 'schema')
  // Off the unfiltered rows: the line says what the environment holds, not
  // what the filters left. Nothing until the listing is in, rather than a
  // count of nothing that would read as an empty environment.
  const components = rows.filter((row) => row.kind === 'schema').length
  const summary =
    documents.isPending || documents.isError
      ? undefined
      : `Everything in ${env.name}: ${counted(rows.length - components, 'document')}, ${counted(components, 'component')}.`

  return (
    <div className="flex min-h-0 flex-col gap-6">
      {created.shown ? (
        <ProjectReady
          project={project}
          environments={environments}
          // The Dismiss button leaves with the banner, and focus would leave
          // with it for the top of the document. The heading is what the
          // banner sat above, so it is where somebody picks up from.
          onDismiss={() => {
            created.dismiss()
            heading.current?.focus()
          }}
        />
      ) : null}
      <PageHeader
        title="Content"
        focusable
        headingRef={heading}
        description={summary}
        actions={
          <NewDocumentDialog
            project={project}
            env={env.key}
            urlEnv={urlEnv}
            prefix=""
            defaultType={null}
          />
        }
      />

      <div className="flex flex-wrap items-end gap-3">
        <ViewRow view={undefined} />
        <div className="flex min-w-56 flex-1 flex-col gap-1">
          <label htmlFor="content-search" className="text-xs font-medium text-muted-foreground">
            Search
          </label>
          <Input
            id="content-search"
            type="search"
            autoComplete="off"
            spellCheck={false}
            placeholder="By title or key"
            value={q}
            onChange={(event) => {
              // Back to the first page: the rows under the cap are not the
              // rows a new search means.
              setShown(PAGE)
              set({ q: event.target.value === '' ? undefined : event.target.value })
            }}
          />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="content-type" className="text-xs font-medium text-muted-foreground">
            Type
          </label>
          <Select
            value={type ?? 'all'}
            onValueChange={(next) => {
              setShown(PAGE)
              set({ type: next === 'all' ? undefined : (next as ContentKind) })
            }}
          >
            <SelectTrigger id="content-type" className="w-52">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All</SelectItem>
              {KINDS.map((kind) => (
                <SelectItem key={kind} value={kind}>
                  {KIND_LABEL[kind]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="content-status" className="text-xs font-medium text-muted-foreground">
            Status
          </label>
          <NativeSelect
            id="content-status"
            className="w-36"
            value={status ?? ANY}
            onChange={(event) => {
              setShown(PAGE)
              const next = event.target.value
              // Any is the absence of the parameter, as All content is.
              set({ status: next === ANY ? undefined : (next as StatusFilter) })
            }}
          >
            <option value={ANY}>Any</option>
            {STATUS_FILTERS.map((one) => (
              <option key={one} value={one}>
                {CONTENT_STATE_LABEL[STATE_FOR[one]]}
              </option>
            ))}
          </NativeSelect>
        </div>
        <SortControl sort={sort} dir={dir} onChange={(next) => set(next)} />
      </div>

      {startHere ? (
        <StartHere project={project} env={env.key} urlEnv={urlEnv} isOwner={role === 'owner'} />
      ) : null}
      {documents.isPending ? (
        <LoadingState label="Loading content" rows={4} />
      ) : documents.isError ? (
        <ErrorState error={documents.error} onRetry={() => void documents.refetch()} />
      ) : rows.length === 0 ? (
        // Read off the unfiltered rows, not the rendered ones: those are empty
        // for both reasons, and the two are different facts.
        startHere ? null : (
          <EmptyState
            title="No content yet"
            description="Nothing has been created in this environment. Make a page, a document or a component instance to start."
          />
        )
      ) : ordered.length === 0 ? (
        <EmptyState title="No content matches" description={describeFilter(needle, type, status)} />
      ) : (
        <>
          <ContentTable
            rows={visible}
            slug={project.slug}
            urlEnv={urlEnv}
            caption={`${ordered.length} of ${rows.length} in this environment, sorted by ${SORT_LABEL[sort]}, ${dir === 'asc' ? 'ascending' : 'descending'}.`}
          />
          {ordered.length > visible.length ? (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => setShown((was) => was + PAGE)}>
                Show more
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

/**
 * One kind of unfinished work, filtered by the server (spec §3).
 *
 * Not the client-side narrowing beside it, and deliberately so: the review
 * asks that a queue never "silently filter only the current client-side page",
 * and the four views are exactly the questions whose honest answer spans more
 * rows than a page holds. So the address carries the view and its two filters,
 * the API decides what matches, and "Show more" asks for the next page rather
 * than draining the whole thing to draw the first screen.
 */
function QueueIndex({ view }: { view: WorkQueueView }) {
  const { project, env } = shell.useLoaderData()
  const { prefix = '', env: urlEnv } = docs.useSearch()
  const { locale, schema } = Route.useSearch()
  const set = useSetSearch()
  const schemas = useSchemas(project.slug, env.key)
  const queue = useWorkQueue(project.slug, env.key, { view, prefix, locale, schema })

  const items = useMemo(() => (queue.data?.pages ?? []).flatMap((page) => page.items), [queue.data])

  return (
    <div className="flex min-h-0 flex-col gap-6">
      {/* The view's name, and nothing to make here: a view is a question
          about work already in the environment, and New stays on the index
          and the folder summary. */}
      <PageHeader title={VIEW_LABEL[view]} />

      <div className="flex flex-wrap items-end gap-3">
        <ViewRow view={view} />
        <div className="flex flex-col gap-1">
          <label htmlFor="queue-locale" className="text-xs font-medium text-muted-foreground">
            Locale
          </label>
          <NativeSelect
            id="queue-locale"
            className="w-40"
            value={locale ?? ''}
            onChange={(event) => set({ locale: event.target.value || undefined })}
          >
            <option value="">Any locale</option>
            {project.locales.map((one) => (
              <option key={one} value={one}>
                {one}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="queue-schema" className="text-xs font-medium text-muted-foreground">
            Content type
          </label>
          <NativeSelect
            id="queue-schema"
            className="w-52"
            value={schema ?? ''}
            onChange={(event) => set({ schema: event.target.value || undefined })}
          >
            <option value="">Any type</option>
            {(schemas.data?.items ?? []).map((one) => (
              <option key={one.name} value={one.name}>
                {one.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>

      {queue.isPending ? (
        <LoadingState label="Loading unfinished work" rows={4} />
      ) : queue.isError ? (
        <ErrorState error={queue.error} onRetry={() => void queue.refetch()} />
      ) : items.length === 0 && !queue.hasNextPage ? (
        <EmptyState
          title="Nothing needs doing here"
          description={describeQueue(view, prefix, locale, schema)}
        />
      ) : (
        <>
          <QueueTable
            items={items}
            slug={project.slug}
            urlEnv={urlEnv}
            caption={`${items.length} rows of unfinished work, ${VIEW_LABEL[view].toLowerCase()}.`}
          />
          <p className="text-xs text-muted-foreground">
            {`${items.length} shown. Measured on drafts.`}
          </p>
          {queue.hasNextPage ? (
            <div className="flex justify-center">
              <Button
                variant="outline"
                onClick={() => void queue.fetchNextPage()}
                disabled={queue.isFetchingNextPage}
              >
                Show more
              </Button>
            </div>
          ) : null}
        </>
      )}
    </div>
  )
}

/**
 * Why a view is empty, naming the filters in force.
 *
 * `describeFilter`'s twin, for the same reason it exists: an empty view with a
 * locale and a type on it means something different from an empty view with
 * neither, and nobody should have to guess which control to clear.
 */
function describeQueue(
  view: WorkQueueView,
  prefix: string,
  locale: string | undefined,
  schema: string | undefined,
): string {
  const parts: string[] = []
  if (prefix !== '') parts.push(`the folder ${prefix}`)
  if (locale !== undefined) parts.push(`the locale ${locale}`)
  if (schema !== undefined) parts.push(`the content type ${schema}`)
  const where = parts.length === 0 ? '' : ` under ${parts.join(' and ')}`
  return `Nothing in this environment${where} is ${VIEW_NOTHING[view]}. Measured on drafts.`
}

/**
 * Why nothing matched, naming the filters that did it.
 *
 * A search, a type and a status are three reasons to be empty and none means
 * the environment is, so the sentence says which one is in force rather than
 * leaving somebody to guess which box to clear.
 */
function describeFilter(
  q: string,
  type: ContentKind | undefined,
  status: StatusFilter | undefined,
): string {
  const parts: string[] = []
  if (q.trim() !== '') parts.push(`the search “${q.trim()}”`)
  if (type !== undefined) parts.push(`the type ${KIND_LABEL[type]}`)
  if (status !== undefined) parts.push(`the status ${CONTENT_STATE_LABEL[STATE_FOR[status]]}`)
  if (parts.length === 0) return 'Nothing here answers to the filters in force.'
  return `Nothing matches ${parts.join(' and ')}.`
}

/** "1 document", "3 components": the page header's count, in words. */
function counted(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? '' : 's'}`
}

/** The Status select's value for no status at all. */
const ANY = 'any'

interface SortControlProps {
  sort: SortKey
  dir: SortDir
  onChange: (next: { sort?: SortKey; dir?: SortDir }) => void
}

/**
 * The order the table is in: which sort, and which way (spec §5.2's ruling).
 *
 * A select rather than clickable headers, because Key, Version and Created
 * left the table as columns and every `?sort=` the index has written must
 * still be one somebody can choose — and an old link to it still the list it
 * named. The direction is a toggle of its own beside it rather than ten
 * options in the select: the select then says only what it orders by, and
 * turning the list round is one press, as a second click on a header was.
 *
 * Choosing another sort keeps the direction in force; the toggle beside it
 * says which that is.
 */
function SortControl({ sort, dir, onChange }: SortControlProps) {
  const ascending = dir === 'asc'
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="content-sort" className="text-xs font-medium text-muted-foreground">
        Sort by
      </label>
      <div className="flex items-center gap-1">
        <NativeSelect
          id="content-sort"
          className="w-36"
          value={sort}
          onChange={(event) => onChange({ sort: event.target.value as SortKey })}
        >
          {SORTS.map((one) => (
            <option key={one} value={one}>
              {SORT_LABEL[one]}
            </option>
          ))}
        </NativeSelect>
        {/* One name whichever way it points, and `aria-pressed` for the
            state: a button whose name changed with every press would leave a
            screen reader unsure whether it said what is or what will be. The
            tooltip says the same name to a pointer, since the button itself
            is only an icon. */}
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Ascending"
                aria-pressed={ascending}
                onClick={() => onChange({ dir: ascending ? 'desc' : 'asc' })}
              >
                {ascending ? (
                  <ArrowUpNarrowWide aria-hidden="true" />
                ) : (
                  <ArrowDownWideNarrow aria-hidden="true" />
                )}
              </Button>
            </TooltipTrigger>
            <TooltipContent>Ascending</TooltipContent>
          </Tooltip>
        </TooltipProvider>
      </div>
    </div>
  )
}
