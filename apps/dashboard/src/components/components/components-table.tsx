import { useMemo } from 'react'
import { Link } from '@tanstack/react-router'
import { EllipsisVertical } from 'lucide-react'
import { useAllDocuments } from '@/api/hooks/documents'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { componentLabel } from '@/lib/component-names'
import { singletonKeyOf, SINGLETONS_SEGMENT } from '@/lib/key'
import { componentPath, documentPath } from '@/lib/tree'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']
type ProjectView = components['schemas']['ProjectView']

interface ComponentsTableProps {
  project: ProjectView
  /** The environment the components belong to. */
  env: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  items: SchemaSummary[]
  /** Opens the one Instances sheet the page holds, on this component. */
  onOpenInstances: (instances: { name: string; label: string }) => void
}

/**
 * What the Fields column says. "No fields" rather than "0 fields": a component
 * nobody has added a field to yet is a state, not a count.
 */
function fieldsText(count: number): string {
  if (count === 0) return 'No fields'
  return count === 1 ? '1 field' : `${count} fields`
}

/** What the Published column says, which is three different facts. */
function publishedText(item: SchemaSummary): string | null {
  if (item.publishedVersion === null) return null
  if (item.version !== null && item.version > item.publishedVersion) {
    return `v${item.publishedVersion} · draft ahead`
  }
  return `v${item.publishedVersion}`
}

/**
 * What the Instances column says, which is four different facts.
 *
 * `2000+` is the bounded scan's own answer (§8.3): the API counts over the
 * first 2000 json keys of the environment, so a count that *is* 2000 means "at
 * least 2000", and printing it bare would be the dashboard asserting a number
 * the API never gave it.
 */
function instancesText(count: number): string {
  if (count === 0) return 'No instances'
  if (count >= 2000) return '2000+ instances'
  return count === 1 ? '1 instance' : `${count} instances`
}

/**
 * Every reusable shape this environment holds, as a table (§6.1): what exists,
 * what each is made of, how much content is already in one, and where to go
 * next with it.
 *
 * A `<caption>` rather than a heading above the table, because it is the
 * table's own name: it is what a screen reader announces on entering it, and
 * what the list of tables on a page is made of.
 */
export function ComponentsTable({
  project,
  env,
  urlEnv,
  items,
  onOpenInstances,
}: ComponentsTableProps) {
  const singletons = useSingletonInstances(project.slug, env)

  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Components</caption>
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              Name
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Fields
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Draft
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Published
            </th>
            <th scope="col" className="px-4 py-2 font-medium">
              Instances
            </th>
            <th scope="col" className="px-4 py-2">
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => {
            const label = componentLabel(item)
            const published = publishedText(item)
            return (
              <tr key={item.name}>
                <td className="px-4 py-2 align-top">
                  <Link
                    to={componentPath(project.slug, item.name)}
                    search={{ env: urlEnv }}
                    className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {label}
                  </Link>
                  {/* The name under the title, in mono, because the name is
                      what every other tool — the key, the `.d.ts`, the file the
                      CLI pulls — calls this thing. Only where it is not already
                      the link's own text. */}
                  {item.title === null ? null : (
                    <p className="font-mono text-xs text-muted-foreground">{item.name}</p>
                  )}
                  {item.embeds.length > 0 ? (
                    <p className="text-xs text-muted-foreground">Embeds {item.embeds.join(', ')}</p>
                  ) : null}
                  {item.singleton ? (
                    <p className="text-xs text-muted-foreground">Singleton</p>
                  ) : null}
                </td>
                <td className="px-4 py-2 align-top">{fieldsText(item.fields)}</td>
                {/* An em dash rather than "None": a component whose document
                    has no version at all is a row the listing built from
                    something other than a draft, and there is nothing to say
                    about it. */}
                <td className="px-4 py-2 align-top font-mono text-xs">
                  {item.version === null ? '—' : `v${item.version}`}
                </td>
                <td className="px-4 py-2 align-top">
                  {published === null ? (
                    <span className="text-muted-foreground">Not published</span>
                  ) : (
                    <span className="font-mono text-xs">{published}</span>
                  )}
                </td>
                <td className="px-4 py-2 align-top">
                  <InstancesCell
                    project={project}
                    urlEnv={urlEnv}
                    item={item}
                    singleton={singletons.keys.has(singletonKeyOf(item.name))}
                    known={singletons.ready}
                    onOpen={() => onOpenInstances({ name: item.name, label })}
                  />
                </td>
                <td className="px-4 py-2 text-right align-top">
                  <RowActions project={project} urlEnv={urlEnv} item={item} label={label} />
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
 * What the Instances cell is: a button, a link, or a sentence.
 *
 * A button when there is something to look at, because opening the sheet is
 * the whole point of the number; plain text at zero, because a button that
 * opens an empty sheet is a button that wasted a click. A singleton has no
 * sheet at all — one instance is not a list — so it is a link to that instance,
 * or the sentence that says it is not there yet.
 */
function InstancesCell({
  project,
  urlEnv,
  item,
  singleton,
  known,
  onOpen,
}: CellProps & { singleton: boolean; known: boolean; onOpen: () => void }) {
  if (item.singleton) {
    if (!known) return <span className="text-muted-foreground">Singleton</span>
    if (!singleton) {
      return <span className="text-muted-foreground">Singleton · not created yet</span>
    }
    return (
      <Link
        to={documentPath(project.slug, singletonKeyOf(item.name))}
        search={{ env: urlEnv, locale: project.defaultLocale, prefix: `${SINGLETONS_SEGMENT}/` }}
        className="rounded-sm underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        Singleton
      </Link>
    )
  }
  if (item.documents === 0) {
    return <span className="text-muted-foreground">No instances</span>
  }
  return (
    <Button variant="link" size="sm" className="h-auto p-0" onClick={onOpen}>
      {instancesText(item.documents)}
    </Button>
  )
}

/**
 * The actions one component has (§6.1), named after it: a column of identical
 * ellipses is a column nobody reading with a screen reader can tell apart.
 *
 * Versions is not here yet, and deliberately: §6.7 opens it with `?versions=`
 * on the builder's own route, and a menu item carrying a search parameter no
 * route reads is a menu item that does nothing. It lands with that route.
 */
function RowActions({ project, urlEnv, item, label }: CellProps & { label: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={`Actions for ${label}`}>
          <EllipsisVertical aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44">
        <DropdownMenuItem asChild>
          <Link to={componentPath(project.slug, item.name)} search={{ env: urlEnv }}>
            Open
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
