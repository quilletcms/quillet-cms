import {
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type Ref,
} from 'react'
import { Link } from '@tanstack/react-router'
import { EllipsisVertical } from 'lucide-react'
import type { LakeField } from '@/api/hooks/lakes'
import { ErrorState } from '@/components/states/error-state'
import { TableCard, TableHead, WIDE_CELL } from '@/components/table-card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import { copy } from '@/lib/copy'
import { folderOf } from '@/lib/key'
import { MAX_LAKE_PATH_LENGTH, servedIn } from '@/lib/lakes'
import { documentPath } from '@/lib/tree'
import { TranslationMarks } from './translation-marks'
import { fieldInputId, type DraftField } from './use-lake-draft'
import { useStableKeys, useWindowedRows } from './use-windowed-rows'

/** What the page can ask of the table. */
export interface FieldTableHandle {
  /**
   * Puts focus in a row's path input, drawing the row first if the window
   * is elsewhere — after a removal, after Enter moved a row, and on a Save
   * refused for a row the person cannot see.
   */
  focusRow(id: string): void
}

/** A row's height before it is measured: a one-line value under the padding. */
const ROW_ESTIMATE = 61

interface FieldTableProps {
  slug: string
  /** The `?env=` the URL carries, so a link to a copy stays in this environment. */
  urlEnv: string | undefined
  locales: string[]
  defaultLocale: string
  /** The locale the Value column is about. */
  locale: string
  /** The rows, drawn in the order given: the page sorts them by path. */
  fields: DraftField[]
  /**
   * The fields route's answer by copy key, so a renamed field keeps its row
   * data; `null` while that read is in flight.
   */
  info: ReadonlyMap<string, LakeField> | null
  /** Why the fields read failed, if it did. The paths are drawn regardless. */
  infoError: unknown
  /** Asks the fields route again. */
  onRetry: () => void
  problems: ReadonlyMap<string, string>
  onRename(id: string, name: string): void
  /**
   * A row's path edit is done — the input lost focus, or Enter was pressed —
   * so the row may move to where its new path sorts.
   */
  onCommit(id: string, how: 'blur' | 'enter'): void
  onRemove(id: string): void
  ref?: Ref<FieldTableHandle>
}

/** The id of the message under a row's input, for its `aria-describedby`. */
const problemId = (id: string) => `${id}-problem`

/**
 * What the Value column says for one field in one locale (design §8.2).
 *
 * Served or not is decided from the states (`servedIn`), for every type: a
 * locale with nothing to serve says so in muted words rather than as a blank
 * that reads as an empty string. A served text copy shows its published
 * preview; a json copy has no excerpt to give, so it says where to see it.
 * Either is marked `↩` when it is the default locale's standing in — with the
 * words beside the mark for whoever cannot see it.
 */
function Value({
  field,
  locale,
  defaultLocale,
}: {
  field: LakeField
  locale: string
  defaultLocale: string
}) {
  if (!field.exists) return <span>{copy.lakes.noSuchCopy}</span>
  const served = servedIn(field, locale, defaultLocale)
  const preview = field.locales[locale]?.preview
  if (served === null || (field.type !== 'json' && preview === undefined)) {
    return <span className="text-muted-foreground">{copy.lakes.notPublished}</span>
  }
  const marker =
    served === 'default' ? (
      <>
        {' '}
        <span aria-hidden="true" className="text-muted-foreground">
          ↩
        </span>
        <span className="sr-only">{copy.lakes.inheritedValue(defaultLocale)}</span>
      </>
    ) : null
  if (field.type === 'json') {
    return (
      <span>
        <span className="text-muted-foreground">{copy.lakes.jsonValue}</span>
        {marker}
      </span>
    )
  }
  return (
    <span>
      {preview}
      {marker}
    </span>
  )
}

/**
 * A lake's fields, one row each, sorted by path: the path (edited in place),
 * the copy it points at, that copy's value in the chosen locale and a mark per
 * project locale (design §8.2, spec §6.1).
 *
 * The rows are drawn in the order `fields` gives them. The page sorts them,
 * and holds a row whose path is being typed where it was until the edit is
 * committed (`onCommit`), so a row never moves out from under the caret.
 *
 * The paths come from the draft and the rest from the fields route, joined on
 * the copy key — so a failed or slow read still draws every path, and a row
 * added in this browser says it has to be saved before the route can describe
 * it (§16.14) instead of pretending it has no translations.
 *
 * The phone rule the other tables follow: below 640 px the header row goes,
 * and so do Value and Translations; the copy cell carries the value on a
 * muted line instead.
 *
 * A lake holds up to 10 000 fields, so the rows are drawn a window at a time
 * (`useWindowedRows`) inside a box of their own that scrolls under a sticky
 * header. It stays a table: `aria-rowcount` says how many rows there are and
 * each drawn row's `aria-rowindex` where it sits, the header being row 1. The
 * row focus is in is drawn wherever the window is, so typing in a path,
 * scrolling away and back, keeps both the text and the caret — and so is a
 * row whose menu is open, focus or not: Safari does not focus a button it
 * clicks, and the menu is drawn outside the row.
 */
export function FieldTable({
  slug,
  urlEnv,
  locales,
  defaultLocale,
  locale,
  fields,
  info,
  infoError,
  onRetry,
  problems,
  onRename,
  onCommit,
  onRemove,
  ref,
}: FieldTableProps) {
  const failed = infoError !== null && infoError !== undefined
  // How many rows before each one point at the same copy, so two rows for one
  // copy — which a lake may hold — do not share an input name.
  const occurrences = useMemo(() => {
    const seen = new Map<string, number>()
    return fields.map(({ key }) => {
      const occurrence = (seen.get(key) ?? 0) + 1
      seen.set(key, occurrence)
      return occurrence
    })
  }, [fields])

  const ids = useStableKeys(fields, (row) => row.id)
  // The row focus is in, and the row whose menu is open: drawn wherever the
  // window is (see above). Focus has left the table once it is elsewhere,
  // and the row goes back to being drawn only when it is in view.
  const [active, setActive] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState<string | null>(null)
  const pinned = menuOpen ?? active
  const keep = useMemo(() => (pinned === null ? -1 : ids.indexOf(pinned)), [ids, pinned])
  const scroller = useRef<HTMLDivElement>(null)
  const head = useRef<HTMLTableSectionElement>(null)
  // The header's height, which the rows' offsets start below: none below
  // 640 px, where the header is not drawn.
  const [headerHeight, setHeaderHeight] = useState(0)
  useLayoutEffect(() => {
    const element = head.current
    if (element === null) return
    const measure = () => setHeaderHeight(element.offsetHeight)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const windowed = useWindowedRows({
    scrollRef: scroller,
    keys: ids,
    estimateSize: ROW_ESTIMATE,
    keep,
    stickyHeader: headerHeight,
  })
  const { scrollToIndex } = windowed

  // A row asked for by `focusRow`, focused once it is drawn — without the
  // browser's scroll, which would go to the row's estimated place: the
  // virtualizer's own scroll, asked for alongside, follows it there.
  const pending = useRef<string | null>(null)
  const focusPending = useCallback(() => {
    const id = pending.current
    if (id === null) return
    const input = document.getElementById(fieldInputId(id))
    if (input === null) return
    pending.current = null
    input.focus({ preventScroll: true })
  }, [])
  useEffect(focusPending)
  useImperativeHandle(
    ref,
    () => ({
      focusRow(id) {
        const index = ids.indexOf(id)
        if (index === -1) return
        pending.current = id
        setActive(id)
        scrollToIndex(index)
        focusPending()
      },
    }),
    [ids, focusPending, scrollToIndex],
  )

  // The row components are memoised, so the page's handlers — new on every
  // render — reach them through one stable set that reads the latest.
  const handlers = useRef({ onRename, onCommit, onRemove })
  useEffect(() => {
    handlers.current = { onRename, onCommit, onRemove }
  })
  const stable = useMemo(
    () => ({
      rename: (id: string, name: string) => handlers.current.onRename(id, name),
      commit: (id: string, how: 'blur' | 'enter') => handlers.current.onCommit(id, how),
      remove: (id: string) => handlers.current.onRemove(id),
      // A menu closed by Escape or by choosing from it gives focus back to
      // its button, so its row is handed from the one pin to the other; one
      // closed by a click elsewhere does not, and its row is let go.
      menu: (id: string, open: boolean, clickedAway: boolean) => {
        setMenuOpen(open ? id : null)
        if (!open && !clickedAway) setActive(id)
      },
    }),
    [],
  )

  const spacer = (height: number, key: string) =>
    height > 0 ? (
      <tr key={key} aria-hidden="true" className="border-0">
        <td colSpan={5} className="p-0" style={{ height }} />
      </tr>
    ) : null

  return (
    <TableCard>
      {/* `relative` for `TableCard`'s reason, one box further in: the
          header's `sr-only` words are laid out against the box that scrolls.
          The scroll padding keeps a focused row out from under the header. */}
      <div ref={scroller} className="relative max-h-[70vh] scroll-pt-10 overflow-auto">
        <table
          aria-label="Fields"
          aria-rowcount={fields.length + 1}
          className="w-full text-left text-sm sm:table-fixed"
        >
          {/* Widths for the fixed layout from 640 px, so a column does not
              change width as other rows scroll into the window. */}
          <colgroup>
            <col />
            <col className="hidden sm:table-column sm:w-[22%]" />
            <col className="hidden sm:table-column sm:w-[22%]" />
            <col className="hidden sm:table-column sm:w-[26%]" />
            <col className="w-12" />
          </colgroup>
          <TableHead ref={head} className="sticky top-0 z-10 bg-card text-muted-foreground">
            <tr aria-rowindex={1} className="bg-muted/40">
              <th scope="col" className="px-4 py-2.5 font-medium">
                {copy.lakes.columns.field}
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                {copy.lakes.columns.copy}
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                {copy.lakes.columns.value(locale)}
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                {copy.lakes.columns.translations}
              </th>
              <th scope="col" className="w-12 px-2 py-2.5">
                <span className="sr-only">{copy.lakes.columns.actions}</span>
              </th>
            </tr>
          </TableHead>
          <tbody
            className="divide-y"
            onFocus={(event) => {
              const row = (event.target as HTMLElement).closest<HTMLElement>('tr[data-row]')
              if (row?.dataset.row !== undefined) setActive(row.dataset.row)
            }}
            onBlur={(event) => {
              const to = event.relatedTarget
              // On to another row: its own focus event says which.
              if (to instanceof Node && event.currentTarget.contains(to)) return
              // The window losing focus, not the table: focus is still here.
              if (to === null && event.currentTarget.contains(document.activeElement)) return
              setActive(null)
            }}
          >
            {/* One flat list of keyed rows and spaces: nested in arrays of
                their own, a row would be matched by its array's position, and
                every row would be drawn anew — focus and all — whenever the
                window moved by one. */}
            {windowed.rows.flatMap(({ item, gapBefore }) => {
              const row = fields[item.index]
              return [
                spacer(gapBefore, `${row.id}-space`),
                <FieldRow
                  key={row.id}
                  measure={windowed.measure}
                  index={item.index}
                  row={row}
                  occurrence={occurrences[item.index]}
                  known={info?.get(row.key)}
                  infoState={info === null ? (failed ? 'failed' : 'pending') : 'read'}
                  problem={problems.get(row.id) ?? null}
                  slug={slug}
                  urlEnv={urlEnv}
                  locales={locales}
                  defaultLocale={defaultLocale}
                  locale={locale}
                  handlers={stable}
                />,
              ]
            })}
            {spacer(windowed.gapAfter, 'end-space')}
          </tbody>
        </table>
      </div>
      {failed ? <ErrorState error={infoError} onRetry={onRetry} className="m-4 py-6" /> : null}
    </TableCard>
  )
}

interface FieldRowProps {
  measure: (element: Element | null) => void
  /** Where the row sits in `fields`, from 0. */
  index: number
  row: DraftField
  occurrence: number
  /** The fields route's answer for the row's copy, if it gave one. */
  known: LakeField | undefined
  /** Whether that route has answered, is still asked, or failed. */
  infoState: 'read' | 'pending' | 'failed'
  problem: string | null
  slug: string
  urlEnv: string | undefined
  locales: string[]
  defaultLocale: string
  locale: string
  handlers: {
    rename(id: string, name: string): void
    commit(id: string, how: 'blur' | 'enter'): void
    remove(id: string): void
    menu(id: string, open: boolean, clickedAway: boolean): void
  }
}

/**
 * One field's row. Memoised: a keystroke changes one row, and with a window of
 * forty drawn the other thirty-nine have nothing to draw again.
 */
const FieldRow = memo(function FieldRow({
  measure,
  index,
  row,
  occurrence,
  known,
  infoState,
  problem,
  slug,
  urlEnv,
  locales,
  defaultLocale,
  locale,
  handlers,
}: FieldRowProps) {
  const field = useMemo(
    () => (known === undefined ? undefined : { ...known, name: row.name }),
    [known, row.name],
  )
  const label = row.name === '' ? row.key : row.name
  // Whether the menu is closing because of a click outside it, which Radix
  // says before it says the menu closed.
  const clickedAway = useRef(false)
  // In flight, failed, not saved yet, or described: four different
  // things for the two columns the fields route draws.
  const pending = infoState === 'pending'
  const unsaved = infoState === 'read' && field === undefined
  const link = (
    <Link
      to={documentPath(slug, row.key)}
      search={{ env: urlEnv, locale, prefix: folderOf(row.key) }}
      className="rounded-sm font-mono text-xs break-all underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {row.key}
    </Link>
  )
  return (
    <tr
      ref={measure}
      data-index={index}
      data-row={row.id}
      aria-rowindex={index + 2}
      className="align-top"
    >
      <td className="px-4 py-3">
        <Input
          id={fieldInputId(row.id)}
          value={row.name}
          onChange={(event) => handlers.rename(row.id, event.target.value)}
          onBlur={() => handlers.commit(row.id, 'blur')}
          onKeyDown={(event) => {
            // Not the Enter that ends an IME composition: that one
            // finishes a character, not the path.
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              handlers.commit(row.id, 'enter')
            }
          }}
          // A ceiling for typing; a pasted path past it is still
          // judged by the message below, which says why.
          maxLength={MAX_LAKE_PATH_LENGTH}
          spellCheck={false}
          autoComplete="off"
          aria-label={copy.lakes.fieldInput(row.key, occurrence)}
          aria-invalid={problem !== null || undefined}
          aria-describedby={problem === null ? undefined : problemId(row.id)}
          className="min-w-40 font-mono"
        />
        {problem === null ? null : (
          <p id={problemId(row.id)} className="mt-1 text-xs text-destructive">
            {problem}
          </p>
        )}
      </td>
      <td className="px-4 py-3">
        <div className="flex flex-wrap items-center gap-1.5 pt-1.5">
          {link}
          {field !== undefined && !field.exists ? (
            <Badge variant="outline">{copy.lakes.missingCopy}</Badge>
          ) : null}
        </div>
        {field === undefined ? null : (
          <p data-testid="stacked" className="mt-1 text-xs sm:hidden">
            <Value field={field} locale={locale} defaultLocale={defaultLocale} />
          </p>
        )}
      </td>
      {unsaved ? (
        <td colSpan={2} className={`${WIDE_CELL} text-muted-foreground`}>
          {copy.lakes.notSavedYet}
        </td>
      ) : (
        <>
          <td className={WIDE_CELL}>
            {pending ? (
              <Skeleton className="mt-1.5 h-4 w-32" />
            ) : field === undefined ? null : (
              <Value field={field} locale={locale} defaultLocale={defaultLocale} />
            )}
          </td>
          <td className={WIDE_CELL}>
            {pending ? (
              <Skeleton className="mt-1.5 h-4 w-40" />
            ) : field === undefined ? null : (
              <TranslationMarks field={field} locales={locales} defaultLocale={defaultLocale} />
            )}
          </td>
        </>
      )}
      <td className="px-2 py-2">
        {/* Not modal, the trade every row menu here makes: a modal
            menu hides the whole page from assistive technology for
            a two-item list on one row. */}
        <DropdownMenu
          modal={false}
          onOpenChange={(open) => {
            handlers.menu(row.id, open, clickedAway.current)
            clickedAway.current = false
          }}
        >
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={copy.lakes.rowActions(label)}>
              <EllipsisVertical aria-hidden="true" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="min-w-40"
            onInteractOutside={() => {
              clickedAway.current = true
            }}
          >
            {/* Nothing to open for a copy that does not exist. */}
            {field !== undefined && !field.exists ? null : (
              <DropdownMenuItem asChild>
                <Link
                  to={documentPath(slug, row.key)}
                  search={{ env: urlEnv, locale, prefix: folderOf(row.key) }}
                >
                  {copy.lakes.openCopy}
                </Link>
              </DropdownMenuItem>
            )}
            <DropdownMenuItem variant="destructive" onSelect={() => handlers.remove(row.id)}>
              {copy.lakes.removeField}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </td>
    </tr>
  )
})
