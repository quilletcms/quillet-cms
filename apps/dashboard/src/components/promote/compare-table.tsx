import { useId, useState, type ReactNode } from 'react'
import {
  Braces,
  ChevronDown,
  ChevronRight,
  Equal,
  FileText,
  Folder,
  Minus,
  Pencil,
  Plus,
} from 'lucide-react'
import { cn } from 'cn'
import { errorMessage } from '@/api/errors'
import { folderOf, isIndexKey, isSchemaKey } from '@/lib/key'
import { Banner } from '@/components/states/banner'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { copy } from '@/lib/copy'
import { CompareRow } from './compare-row'
import type { CompareItem, CompareSummary } from '@/api/hooks/promotion'

/** The identity a row has across filters, pages and a selection: `key@locale`. */
export function rowId(item: Pick<CompareItem, 'key' | 'locale'>): string {
  return `${item.key}@${item.locale}`
}

type Status = CompareItem['status']

/**
 * What a refusal had to say about one row (§9.6).
 *
 * Both marks belong on the row rather than in the banner over the table: a
 * sentence about `landing/spring` is only actionable beside `landing/spring`,
 * and a person whose promotion was refused for two entries out of fourteen
 * should not have to read a list of keys and find them again themselves.
 */
export interface RowMark {
  /** The version the target holds now, for a row whose base moved under it. */
  movedTo?: number | null
  /** A 422's sentence, and the field path it was keyed by, minus `entries.N.`. */
  refusal?: { path: string; message: string }
}

/**
 * The word and the icon each status is drawn with — never colour alone (§9.3).
 *
 * `Unchanged` is off to begin with because it is the one status nobody came
 * here to act on, and on a real environment it is most of the report.
 */
const STATUSES: { status: Status; word: string; icon: typeof Plus; on: boolean }[] = [
  { status: 'added', word: 'Added', icon: Plus, on: true },
  { status: 'changed', word: 'Changed', icon: Pencil, on: true },
  { status: 'removed', word: 'Removed', icon: Minus, on: true },
  { status: 'unchanged', word: 'Unchanged', icon: Equal, on: false },
]

const DEFAULT_SHOWN = new Set<Status>(
  STATUSES.filter((entry) => entry.on).map((entry) => entry.status),
)

interface CompareTableProps {
  slug: string
  from: string
  to: string
  /** Every row drained so far, in `(key, locale)` order. */
  items: CompareItem[]
  summary: CompareSummary | null
  /** What the report is: nothing asked for yet, in flight, refused, or here. */
  state: 'idle' | 'pending' | 'error' | 'ready'
  error: unknown
  onRetry: () => void
  /** Whether there is another page still coming. */
  draining: boolean
  /** How much of the report has arrived, and how much there is (§9.3). */
  loaded: number
  total: number
  /** When the first page landed, in words — "just now", "2 minutes ago". */
  comparedWhen: string
  selection: Set<string>
  onSelection: (next: Set<string>) => void
  /** Adds the folders of a row's missing references to the scope form (§9.3). */
  onAddToScope: (folders: string[]) => void
  /** What the last refusal said about particular rows, by `rowId` (§9.6). */
  marks?: Map<string, RowMark>
}

/**
 * The report, with the filters and the selection that turn it into a promotion
 * (§9.3).
 *
 * The filters and the key box are this component's own state rather than the
 * address's: they are a view of an answer that is already here, and a reload
 * that restored them would be restoring them over a report that has to be asked
 * for again anyway. What *is* in the address is what was compared.
 *
 * Every filter and every Select item acts over the whole drained report and not
 * over a page of it, which is why §9.3 drains rather than pages: a selection
 * made across four pages of a table nobody can see all of is a promotion
 * somebody has to trust rather than read.
 */
export function CompareTable({
  slug,
  from,
  to,
  items,
  summary,
  state,
  error,
  onRetry,
  draining,
  loaded,
  total,
  comparedWhen,
  selection,
  onSelection,
  onAddToScope,
  marks,
}: CompareTableProps) {
  const [shown, setShown] = useState<Set<Status>>(new Set(DEFAULT_SHOWN))
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const queryId = useId()

  const visible = items.filter((item) => shown.has(item.status) && item.key.includes(query.trim()))
  const visibleIds = new Set(visible.map(rowId))

  const showAll = () => {
    setShown(new Set(STATUSES.map((entry) => entry.status)))
    setQuery('')
  }

  const select = (pick: (item: CompareItem) => boolean) => {
    const next = new Set(selection)
    for (const item of items.filter(pick)) {
      if (!conflicted(item)) next.add(rowId(item))
    }
    onSelection(next)
  }

  return (
    <div
      data-testid="compare-report"
      aria-busy={draining || undefined}
      className="flex flex-col gap-3"
    >
      {summary ? (
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm text-muted-foreground">
            {copy.promote.summary(summary, to, from, comparedWhen)}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            {copy.promote.compareAgain}
          </Button>
        </div>
      ) : null}

      {/* Under the summary, as §9.3 places it, and inside the busy region so a
          screen reader is told the table is still filling rather than short. */}
      {draining ? (
        <p className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
          {copy.promote.loadingOf(loaded, total)}
        </p>
      ) : null}

      {/* A page that failed after other pages landed (§9.3, R30). The report
          stays — two pages of a real comparison are worth more than a screen
          that says only what went wrong — so the refusal is a banner over it
          rather than the `ErrorState` below, which is for a drain that has
          nothing behind it. The API's own sentence: on this screen a 429 is
          about the *comparison*, and §9.6's promotion wording is not. */}
      {state === 'ready' && error !== undefined && error !== null ? (
        <Banner
          tone="error"
          action={
            <Button type="button" variant="outline" size="sm" onClick={onRetry}>
              {copy.tryAgain}
            </Button>
          }
        >
          {errorMessage(error)}
        </Banner>
      ) : null}

      {state === 'idle' ? (
        <EmptyState title={copy.promote.choose} description={copy.promote.chooseHelp} />
      ) : state === 'error' ? (
        <ErrorState error={error} onRetry={onRetry} />
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <div role="group" aria-label="Filter by status" className="flex flex-wrap gap-1">
              {STATUSES.map(({ status, word, icon: Icon }) => (
                <button
                  key={status}
                  type="button"
                  aria-pressed={shown.has(status)}
                  className="flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-muted aria-pressed:text-foreground"
                  onClick={() => {
                    const next = new Set(shown)
                    if (!next.delete(status)) next.add(status)
                    setShown(next)
                  }}
                >
                  <Icon aria-hidden="true" className="size-3.5" />
                  {word}
                </button>
              ))}
            </div>
            <div className="flex min-w-60 flex-1 flex-col gap-1">
              <label htmlFor={queryId} className="text-xs font-medium text-muted-foreground">
                Filter by key
              </label>
              <Input
                id={queryId}
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="sm">
                  Select
                  <ChevronDown aria-hidden="true" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => select((item) => item.status === 'added')}>
                  Select all added
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => select((item) => item.status === 'changed')}>
                  Select all changed
                </DropdownMenuItem>
                {/* The one item that says what it does, because a deletion is
                    the one choice here that destroys something (§9.3). */}
                <DropdownMenuItem onSelect={() => select((item) => item.status === 'removed')}>
                  {copy.promote.selectAllRemoved(to)}
                </DropdownMenuItem>
                <DropdownMenuItem
                  onSelect={() =>
                    select((item) => item.status !== 'removed' && visibleIds.has(rowId(item)))
                  }
                >
                  Select all shown
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onSelection(new Set())}>
                  Clear selection
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>

          {state === 'ready' && items.length === 0 ? (
            <EmptyState
              title={copy.promote.nothingToCompare}
              description={copy.promote.nothingInEither(from, to)}
            />
          ) : state === 'ready' && visible.length === 0 ? (
            <EmptyState
              title={copy.promote.noRowsMatch}
              description={copy.promote.everyRowHidden}
              action={
                <Button type="button" variant="outline" onClick={showAll}>
                  {copy.promote.showAll}
                </Button>
              }
            />
          ) : (
            <div className="relative overflow-x-auto rounded-xl border">
              {/* `relative` is load-bearing: `sr-only` is `position: absolute`,
                  and with no positioned ancestor the two visually-hidden
                  column headings below resolve against the initial containing
                  block — at the static position they would have had, which on
                  this screen is below the fold. That lengthens the *document*
                  rather than this box, and the shell grows a page scrollbar of
                  its own beside the one `main` already has (§9.10). Scoped
                  here, so every hidden cell label in this table is measured
                  against the table. */}
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-8 px-3 py-2">
                      <span className="sr-only">Selected</span>
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Status
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Key
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Locale
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Type
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Title
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Versions
                    </th>
                    <th scope="col" className="px-3 py-2">
                      <span className="sr-only">Diff</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {state === 'pending'
                    ? Array.from({ length: 8 }, (_, row) => (
                        <tr key={row} data-testid="compare-skeleton-row" className="border-b">
                          <td colSpan={8} className="px-3 py-2">
                            <Skeleton className="h-6 w-full" />
                          </td>
                        </tr>
                      ))
                    : visible.map((item) => (
                        <Row
                          key={rowId(item)}
                          slug={slug}
                          from={from}
                          to={to}
                          item={item}
                          checked={selection.has(rowId(item))}
                          expanded={open.has(rowId(item))}
                          onToggle={() => {
                            const next = new Set(selection)
                            if (!next.delete(rowId(item))) next.add(rowId(item))
                            onSelection(next)
                          }}
                          onExpand={() => {
                            const next = new Set(open)
                            if (!next.delete(rowId(item))) next.add(rowId(item))
                            setOpen(next)
                          }}
                          onAddToScope={onAddToScope}
                          mark={marks?.get(rowId(item))}
                        />
                      ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

/** Whether a row holds a different kind of document on each side (§8.6). */
function conflicted(item: CompareItem): boolean {
  return item.targetType !== null && item.targetType !== item.type
}

interface RowProps {
  slug: string
  from: string
  to: string
  item: CompareItem
  checked: boolean
  expanded: boolean
  onToggle: () => void
  onExpand: () => void
  onAddToScope: (folders: string[]) => void
  /** What the last refusal said about this row, if it said anything. */
  mark?: RowMark
}

function Row({
  slug,
  from,
  to,
  item,
  checked,
  expanded,
  onToggle,
  onExpand,
  onAddToScope,
  mark,
}: RowProps) {
  const id = useId()
  const conflict = conflicted(item)
  const reason = conflict
    ? copy.promote.typeConflict(item.type, item.targetType ?? '', to)
    : undefined
  const name = `${item.key} (${item.locale})`

  return (
    <>
      <tr className="border-b align-top">
        <td className="px-3 py-2">
          <Checkbox
            checked={checked}
            aria-label={name}
            // `aria-disabled` rather than `disabled`: the box has to stay
            // reachable to say why it refuses (§9.3).
            aria-disabled={conflict || undefined}
            aria-describedby={conflict ? `${id}-reason` : undefined}
            onCheckedChange={() => {
              if (!conflict) onToggle()
            }}
          />
        </td>
        <td className="px-3 py-2">
          <StatusChip status={item.status} />
        </td>
        <td className="px-3 py-2">
          <span className="flex items-center gap-2 font-mono text-xs break-all">
            <KeyIcon keyName={item.key} />
            {item.key}
          </span>
        </td>
        <td className="px-3 py-2 font-mono text-xs">{item.locale}</td>
        <td className="px-3 py-2">{item.type}</td>
        <td className="px-3 py-2">
          <span className="block">{item.title ?? '—'}</span>
          {item.metadataDiffers ? (
            <span className="mt-0.5 block text-xs text-muted-foreground">
              {copy.promote.metadataDiffers}
            </span>
          ) : null}
          {item.missingRefs.length > 0 ? (
            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              {copy.promote.missingRefs(item.missingRefs.length)}
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 text-xs"
                onClick={() => onAddToScope(item.missingRefs.map(folderOf))}
              >
                {copy.promote.addToScope}
              </Button>
            </span>
          ) : null}
          {reason ? (
            <span id={`${id}-reason`} className="mt-0.5 block text-xs text-destructive">
              {reason}
            </span>
          ) : null}
          {mark?.movedTo !== undefined ? (
            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-destructive">
              {copy.promote.changedIn(to)}
              <span className="font-mono tabular-nums">{version(mark.movedTo)}</span>
            </span>
          ) : null}
          {mark?.refusal ? (
            <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-destructive">
              <Badge variant="outline" className="text-destructive">
                {copy.promote.refused}
              </Badge>
              <code className="font-mono">{mark.refusal.path}</code>
              <span>{mark.refusal.message}</span>
            </span>
          ) : null}
        </td>
        <td className="px-3 py-2 font-mono text-xs whitespace-nowrap tabular-nums">
          {version(item.sourceVersion)} → {version(item.targetVersion)}
        </td>
        <td className="px-3 py-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls={`${id}-diff`}
            onClick={onExpand}
          >
            {expanded ? <ChevronDown aria-hidden="true" /> : <ChevronRight aria-hidden="true" />}
            Show diff
          </Button>
        </td>
      </tr>
      {expanded ? (
        <tr className="border-b bg-muted/30">
          <td id={`${id}-diff`} colSpan={8} className="px-3 py-3">
            <CompareRow slug={slug} from={from} to={to} item={item} />
          </td>
        </tr>
      ) : null}
    </>
  )
}

/** `v7`, or an em dash where that side has no head at all. */
function version(number: number | null): string {
  return number === null ? '—' : `v${number}`
}

function StatusChip({ status }: { status: Status }) {
  const entry = STATUSES.find((one) => one.status === status)!
  const Icon = entry.icon
  return (
    <Badge
      variant="outline"
      className={cn(
        'gap-1',
        status === 'added' && 'text-primary',
        status === 'removed' && 'text-destructive',
      )}
    >
      {/* Named rather than hidden: the word beside it is the same word, but a
          chip is the one place in this table where the icon carries meaning,
          and §9.3 asks for both. */}
      <Icon role="img" aria-label={entry.word} />
      {entry.word}
    </Badge>
  )
}

/**
 * What a key *is*, the way the tree says it (§9.3): a component, a folder's own
 * settings, or an ordinary document — the last of which is not named, because a
 * table of documents announcing "Document" forty times says nothing.
 */
function KeyIcon({ keyName }: { keyName: string }): ReactNode {
  const className = 'size-3.5 shrink-0 text-muted-foreground'
  if (isSchemaKey(keyName)) return <Braces role="img" aria-label="Schema" className={className} />
  if (isIndexKey(keyName)) {
    return <Folder role="img" aria-label="Folder settings" className={className} />
  }
  return <FileText aria-hidden="true" className={className} />
}
