import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import { cn } from 'cn'
import { EllipsisVertical } from 'lucide-react'
import { errorMessage, isApiError } from '@/api/errors'
import { documentQuery, useAllDocuments, usePutDocument } from '@/api/hooks/documents'
import { qk } from '@/api/keys'
import { ContentStatus } from '@/components/content/content-status'
import { contentStatus } from '@/components/content/content-status-state'
import { useDocumentSchema } from '@/components/editor/use-document-schema'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { componentLabel, deletionBlockedBy } from '@/lib/components'
import { SCHEMAS_SEGMENT, singletonKeyOf, SINGLETONS_SEGMENT } from '@/lib/key'
import { seedFor } from '@/lib/schema-seed'
import { componentPath, documentPath } from '@/lib/tree'
import { DeleteComponent } from './delete-component'
import { DuplicateDialog } from './duplicate-dialog'
import { NewInstanceDialog } from './new-instance-dialog'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']
type ProjectView = components['schemas']['ProjectView']
type DocumentView = components['schemas']['DocumentView']

interface ComponentsTableProps {
  project: ProjectView
  /** The environment the components belong to. */
  env: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  items: SchemaSummary[]
  /** Opens the one Instances sheet the page holds, on this component. */
  /** Where a failure that is about the page rather than a field goes (§9.2). */
  onFailure: (message: string | null) => void
}

/**
 * What the Fields column says. "No fields" rather than "0 fields": a component
 * nobody has added a field to yet is a state, not a count.
 */
function fieldsText(count: number): string {
  if (count === 0) return 'No fields'
  return count === 1 ? '1 field' : `${count} fields`
}

/**
 * What the Used by column says (spec §5.5): what the component's instances
 * are, counted from the listing's own number.
 *
 * A page component's instances are pages, so they are counted as pages — the
 * word somebody looking for "where is this used" is listening for. Nothing
 * yet is a state, not a count, so it is a sentence rather than "0 instances".
 *
 * `2000+` is the bounded scan's own answer (§8.3): the API counts over the
 * first 2000 json keys of the environment, so a count that *is* 2000 means "at
 * least 2000", and printing it bare would be the dashboard asserting a number
 * the API never gave it.
 */
function usedByText(count: number, page: boolean): string {
  if (count === 0) return 'Not used yet'
  const [one, many] = page ? ['page', 'pages'] : ['instance', 'instances']
  if (count >= 2000) return `2000+ ${many}`
  return count === 1 ? `1 ${one}` : `${count} ${many}`
}

/**
 * A cell only a wide window draws. Below 640 px the row is stacked instead —
 * the name, then the fields, the use and the status on one muted line (spec
 * §3.6), which the name cell carries itself — the content index's pattern.
 */
const WIDE = 'hidden px-4 py-3 sm:table-cell'

/**
 * Every reusable shape this environment holds, as a table in a card (spec
 * §5.5): what each is, what it is made of, what uses it and where it stands,
 * and where to go next with it.
 *
 * A `<caption>` rather than a heading above the table, because it is the
 * table's own name: it is what a screen reader announces on entering it, and
 * what the list of tables on a page is made of.
 */
export function ComponentsTable({ project, env, urlEnv, items, onFailure }: ComponentsTableProps) {
  const singletons = useSingletonInstances(project.slug, env)
  // Whichever component bodies happen to be in the cache, for the one delete
  // reason the listing cannot answer on its own (§6.5). Never fetched for it:
  // a reference is a courtesy and the API's 409 is the rule.
  const bodies = useCachedBodies(project.slug, env, project.defaultLocale, items)

  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Components</caption>
        <thead className="hidden border-b bg-muted/40 text-xs text-muted-foreground sm:table-header-group">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Component
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Fields
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Used by
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-2.5">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => {
            const label = componentLabel(item)
            const singleton = singletons.keys.has(singletonKeyOf(item.name))
            const usedBy = usedByLabel(item, singleton, singletons.ready)
            const status = contentStatus(item)
            // The name in mono under the title, because the name is what every
            // other tool — the key, the `.d.ts`, the file the CLI pulls — calls
            // this thing; only where it is not already the link's own text.
            // Then what a page component is for, which is why it is here.
            const detail = [
              item.title === null ? null : item.name,
              item.page ? 'makes pages' : null,
            ]
              .filter((part) => part !== null)
              .join(' · ')
            return (
              <tr key={item.name}>
                <td className="px-4 py-3">
                  <Link
                    to={componentPath(project.slug, item.name)}
                    search={{ env: urlEnv }}
                    className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {label}
                  </Link>
                  {/* One muted line under the name, as the content index has
                      it: the mono detail, and on a phone the three columns
                      that are not drawn after it. Words rather than the Used
                      by link: one way to the Instances tab per row, and the
                      row menu's Open is a tap away. A wide window with no
                      detail to show draws no line at all. */}
                  <p
                    data-testid="stacked"
                    className={cn(
                      'mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground',
                      detail === '' && 'sm:hidden',
                    )}
                  >
                    {detail === '' ? null : (
                      <>
                        <span className="font-mono">{detail}</span>
                        <span aria-hidden="true" className="sm:hidden">
                          ·
                        </span>
                      </>
                    )}
                    <span className="sm:hidden">{fieldsText(item.fields)}</span>
                    <span aria-hidden="true" className="sm:hidden">
                      ·
                    </span>
                    <span className="sm:hidden">{usedBy}</span>
                    <span aria-hidden="true" className="sm:hidden">
                      ·
                    </span>
                    <span className="sm:hidden">
                      <ContentStatus status={status} />
                    </span>
                  </p>
                </td>
                <td className={WIDE}>{fieldsText(item.fields)}</td>
                <td className={WIDE}>
                  <UsedByCell
                    project={project}
                    urlEnv={urlEnv}
                    item={item}
                    singleton={singleton}
                    label={usedBy}
                  />
                </td>
                <td className={WIDE}>
                  <ContentStatus status={status} />
                </td>
                <td className="w-12 px-4 py-3 text-right">
                  <RowActions
                    project={project}
                    env={env}
                    urlEnv={urlEnv}
                    item={item}
                    items={items}
                    label={label}
                    bodies={bodies}
                    singletonExists={singleton}
                    onFailure={onFailure}
                  />
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/**
 * Which singleton instances exist, over one listing of the reserved folder.
 *
 * One request for the whole table rather than one `GET` per singleton row: a
 * singleton's key is the one an instance can be *guessed* at (§6.6), so the
 * folder it lives in answers the question for every row at once — and a 404 per
 * row would be a page that reports errors for the ordinary state of a new
 * project.
 */
function useSingletonInstances(slug: string, env: string): { keys: Set<string>; ready: boolean } {
  const { items, isPending, isError } = useAllDocuments(slug, env, `${SINGLETONS_SEGMENT}/`, {
    staleTime: 30_000,
  })
  return useMemo(
    () => ({
      keys: new Set(items.map((item) => item.key)),
      // A listing that is still draining, or that failed, has told nobody
      // anything: the cell says "Singleton" without a link rather than claiming
      // the instance is missing.
      ready: !isPending && !isError,
    }),
    [items, isPending, isError],
  )
}

interface CellProps {
  project: ProjectView
  urlEnv: string | undefined
  item: SchemaSummary
}

/**
 * What the Used by cell is: a link, always — to a singleton's one instance, or
 * to the component's Instances tab.
 */
function UsedByCell({
  project,
  urlEnv,
  item,
  singleton,
  label,
}: CellProps & { singleton: boolean; label: string }) {
  const className = cn(
    'rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50',
    // Muted while nothing uses it, as the mockup has it: a fact about the
    // component rather than a number to follow — though it still goes there.
    !item.singleton && item.documents === 0 && 'text-muted-foreground',
  )
  /**
   * A singleton that exists goes to its one instance; everything else goes to
   * the component's Instances tab.
   *
   * The direct link is kept because it is the better destination — a tab
   * listing exactly one row is a hop for nothing — and because §5.1 takes
   * `_singletons/` out of the tree, which makes this the way there.
   */
  if (item.singleton && singleton) {
    return (
      <Link
        to={documentPath(project.slug, singletonKeyOf(item.name))}
        search={{ env: urlEnv, locale: project.defaultLocale, prefix: `${SINGLETONS_SEGMENT}/` }}
        className={className}
      >
        {label}
      </Link>
    )
  }
  /**
   * Otherwise the tab, whatever the count — and that is the point of it: the
   * one moment somebody goes looking for instances is when they have none and
   * wonder why, and this cell used to be grey text exactly then.
   */
  return (
    <Link
      to="/p/$project/components/$name"
      params={{ project: project.slug, name: item.name }}
      search={{ env: urlEnv, tab: 'instances' as const }}
      className={className}
    >
      {label}
    </Link>
  )
}

/**
 * The words the cell links under, by what the listing says (§6.6).
 *
 * A singleton is one document by its key, not a count, so it keeps its own
 * words. `known` is whether the listing of `_singletons/` has answered: one
 * still draining, or failed, has told nobody anything, so the cell says
 * "Singleton" rather than claiming the instance is missing.
 */
function usedByLabel(item: SchemaSummary, singleton: boolean, known: boolean): string {
  if (item.singleton) {
    if (!known) return 'Singleton'
    return singleton ? 'Singleton' : 'Singleton · not created yet'
  }
  return usedByText(item.documents, item.page)
}

/**
 * Whichever component bodies are already in the cache, by name.
 *
 * Read rather than fetched, and that is the whole point: the one delete reason
 * the listing cannot answer — a `x-quillet.ref` pointing at this component —
 * lives inside another component's body, and fetching every body to draw a
 * table would be a request per row for a courtesy the API already enforces.
 */
function useCachedBodies(
  slug: string,
  env: string,
  locale: string,
  items: SchemaSummary[],
): Record<string, unknown> {
  const client = useQueryClient()
  return Object.fromEntries(
    items.map((item) => [
      item.name,
      client.getQueryData<DocumentView>(
        qk.document(slug, env, `${SCHEMAS_SEGMENT}/${item.name}`, locale),
      )?.content,
    ]),
  )
}

interface RowActionsProps extends CellProps {
  env: string
  items: SchemaSummary[]
  label: string
  bodies: Record<string, unknown>
  /** Whether this singleton's one instance is already there (§6.6). */
  singletonExists: boolean
  onFailure: (message: string | null) => void
}

/**
 * The actions one component has (§6.1), named after it: a column of identical
 * ellipses is a column nobody reading with a screen reader can tell apart.
 *
 * Versions is a *link* rather than something that opens a sheet from here:
 * §6.7 opens the history with `?versions=` on the builder's own route, and a
 * menu item that had to mount that screen and then reach into it would be one
 * click that navigates and a second that opens.
 *
 * The dialogs are rendered beside the menu rather than inside it: a menu closes
 * on select and takes its children with it.
 */
function RowActions({
  project,
  env,
  urlEnv,
  item,
  items,
  label,
  bodies,
  singletonExists,
  onFailure,
}: RowActionsProps) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)
  const [creating, setCreating] = useState(false)
  const [duplicating, setDuplicating] = useState(false)
  const [deleting, setDeleting] = useState(false)

  // The component's own draft and everything it reaches, for the one instance
  // a singleton has — asked for only once somebody opens this menu, because a
  // table of twenty rows would otherwise be twenty closures fetched on render.
  const [reaching, setReaching] = useState(false)
  const { schemas } = useDocumentSchema({
    slug: project.slug,
    env,
    locale: project.defaultLocale,
    name: item.name,
    enabled: reaching && item.singleton,
  })

  const blockedBy = deletionBlockedBy(item, items, bodies)
  // `aria-disabled` rather than `disabled`, the trade the tree's row menu
  // makes: a control that cannot be reached can never say why it is there
  // (§9.4). The reason is also drawn inside the open menu, because an
  // `aria-description` is not something a sighted keyboard user can read.
  const refused = {
    'aria-disabled': blockedBy !== null || undefined,
    'aria-description': blockedBy ?? undefined,
    // A colour that passes rather than a dimmed one that does not, which is
    // the trade the tree's row menu already made. `aria-disabled` is not
    // `disabled`, so axe does not exempt this item — and it reports clean
    // anyway, because `opacity` on the element defeats its contrast
    // computation entirely. Measured in Chrome, settled: the half opacity this
    // carried was **2.59:1** on the destructive red, which starts at 4.77:1
    // and has the least of any token to give. The muted token is 4.74:1 here,
    // and beside items at 19.8:1 it is plainly the one that cannot be picked.
    className: blockedBy === null ? undefined : 'text-muted-foreground',
  }

  /**
   * A singleton's one instance, created on the first open (§6.6).
   *
   * No dialog, because there is nothing to ask: the key is fixed, the folder is
   * fixed, and a title is something the editor can set. The read comes first
   * and the write only if it 404s — `PUT` is an upsert, so an unconditional one
   * would blank the settings of a site that already has them.
   */
  async function openSingleton(): Promise<void> {
    const key = singletonKeyOf(item.name)
    onFailure(null)
    try {
      const existing = await client
        .fetchQuery(documentQuery(project.slug, env, key, project.defaultLocale))
        .catch((error: unknown) => {
          if (isApiError(error) && error.status === 404) return null
          throw error
        })
      if (existing === null) {
        await put.mutateAsync({
          key,
          locale: project.defaultLocale,
          // No `schema`: a singleton is bound to its component by its key, and
          // the API refuses one here — "A singleton is bound to its component."
          body: {
            type: 'json',
            content: seedFor(schemas[item.name], schemas),
            message: 'Created',
          },
        })
      }
    } catch (error) {
      onFailure(errorMessage(error))
      return
    }
    void navigate({
      to: documentPath(project.slug, key),
      search: { env: urlEnv, locale: project.defaultLocale, prefix: `${SINGLETONS_SEGMENT}/` },
    })
  }

  return (
    <>
      {/* Not modal: a modal menu hides the rest of the page from assistive
          technology while it is open — `aria-hidden` over everything behind
          it, focusable controls and all — which for a dialog is the point and
          for a five-item menu on one row is the whole screen going quiet. The
          tree's row menu makes the same trade for the same reason. */}
      <DropdownMenu modal={false} onOpenChange={(open) => open && setReaching(true)}>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" aria-label={`Actions for ${label}`}>
            <EllipsisVertical aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-44">
          <DropdownMenuItem asChild>
            <Link
              to="/p/$project/components/$name"
              params={{ project: project.slug, name: item.name }}
              search={{ env: urlEnv }}
            >
              Open
            </Link>
          </DropdownMenuItem>
          {item.singleton ? (
            <DropdownMenuItem
              // Held until the component has arrived: an instance created
              // before it would be created empty and refused, which is the
              // thing the seed exists to stop. An existing one is only opened,
              // so it never waits.
              disabled={!singletonExists && schemas[item.name] === undefined}
              onSelect={() => void openSingleton()}
            >
              Open instance
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem onSelect={() => setCreating(true)}>New instance</DropdownMenuItem>
          )}
          <DropdownMenuItem onSelect={() => setDuplicating(true)}>Duplicate</DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link
              to="/p/$project/components/$name"
              params={{ project: project.slug, name: item.name }}
              search={{ env: urlEnv, versions: true }}
            >
              Versions
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            // Not destructive while it is refused: the item cannot destroy
            // anything, and the destructive variant's own colour rule would
            // outrank the muted one above it.
            variant={blockedBy === null ? 'destructive' : undefined}
            onSelect={(event) => {
              // A refusal explains itself rather than doing nothing: the item
              // stays reachable, and picking it is how the reason is read.
              if (blockedBy !== null) {
                event.preventDefault()
                return
              }
              setDeleting(true)
            }}
            {...refused}
          >
            Delete
          </DropdownMenuItem>
          {blockedBy === null ? null : (
            <DropdownMenuLabel className="max-w-56 text-xs font-normal text-wrap text-muted-foreground">
              {blockedBy}
            </DropdownMenuLabel>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      <NewInstanceDialog
        project={project}
        env={env}
        urlEnv={urlEnv}
        item={item}
        open={creating}
        onOpenChange={setCreating}
      />
      <DuplicateDialog
        project={project}
        env={env}
        urlEnv={urlEnv}
        item={item}
        names={items.map((other) => other.name)}
        open={duplicating}
        onOpenChange={setDuplicating}
      />
      <DeleteComponent
        slug={project.slug}
        env={env}
        locale={project.defaultLocale}
        item={item}
        open={deleting}
        onOpenChange={setDeleting}
        blockedBy={blockedBy}
      />
    </>
  )
}
