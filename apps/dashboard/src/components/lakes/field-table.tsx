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
import { MAX_FIELD_NAME, servedIn } from '@/lib/lakes'
import { documentPath } from '@/lib/tree'
import { TranslationMarks } from './translation-marks'
import { fieldInputId, type DraftField } from './use-lake-draft'

interface FieldTableProps {
  slug: string
  /** The `?env=` the URL carries, so a link to a copy stays in this environment. */
  urlEnv: string | undefined
  locales: string[]
  defaultLocale: string
  /** The locale the Value column is about. */
  locale: string
  fields: DraftField[]
  /**
   * The fields route's answer by copy key, so a renamed field keeps its row
   * data; `null` while that read is in flight.
   */
  info: ReadonlyMap<string, LakeField> | null
  /** Why the fields read failed, if it did. The names are drawn regardless. */
  infoError: unknown
  /** Asks the fields route again. */
  onRetry: () => void
  problems: ReadonlyMap<string, string>
  onRename(id: string, name: string): void
  onRemove(id: string): void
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
 * A lake's fields, one row each in stored order: the name (edited in place),
 * the copy it points at, that copy's value in the chosen locale and a mark per
 * project locale (design §8.2).
 *
 * The names come from the draft and the rest from the fields route, joined on
 * the copy key — so a failed or slow read still draws every name, and a row
 * added in this browser says it has to be saved before the route can describe
 * it (§16.14) instead of pretending it has no translations.
 *
 * The phone rule the other tables follow: below 640 px the header row goes,
 * and so do Value and Translations; the copy cell carries the value on a
 * muted line instead.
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
  onRemove,
}: FieldTableProps) {
  const failed = infoError !== null && infoError !== undefined
  // How many rows before each one point at the same copy, so two rows for one
  // copy — which a lake may hold — do not share an input name.
  const seen = new Map<string, number>()
  return (
    <TableCard>
      <table aria-label="Fields" className="w-full text-left text-sm">
        <TableHead className="text-muted-foreground">
          <tr>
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
        <tbody className="divide-y">
          {fields.map((row) => {
            const known = info?.get(row.key)
            const field = known === undefined ? undefined : { ...known, name: row.name }
            const problem = problems.get(row.id) ?? null
            const label = row.name === '' ? row.key : row.name
            const occurrence = (seen.get(row.key) ?? 0) + 1
            seen.set(row.key, occurrence)
            // In flight, failed, not saved yet, or described: four different
            // things for the two columns the fields route draws.
            const pending = info === null && !failed
            const unsaved = info !== null && field === undefined
            const link = (
              <Link
                to={documentPath(slug, row.key)}
                search={{ env: urlEnv, locale, prefix: folderOf(row.key) }}
                className="rounded-sm font-mono text-xs underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                {row.key}
              </Link>
            )
            return (
              <tr key={row.id} className="align-top">
                <td className="px-4 py-3">
                  <Input
                    id={fieldInputId(row.id)}
                    value={row.name}
                    onChange={(event) => onRename(row.id, event.target.value)}
                    // A ceiling for typing; a pasted name past it is still
                    // judged by the message below, which says why.
                    maxLength={MAX_FIELD_NAME}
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
                        <TranslationMarks
                          field={field}
                          locales={locales}
                          defaultLocale={defaultLocale}
                        />
                      )}
                    </td>
                  </>
                )}
                <td className="px-2 py-2">
                  {/* Not modal, the trade every row menu here makes: a modal
                      menu hides the whole page from assistive technology for
                      a two-item list on one row. */}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button variant="ghost" size="icon" aria-label={copy.lakes.rowActions(label)}>
                        <EllipsisVertical aria-hidden="true" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="min-w-40">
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
                      <DropdownMenuItem variant="destructive" onSelect={() => onRemove(row.id)}>
                        {copy.lakes.removeField}
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
      {failed ? <ErrorState error={infoError} onRetry={onRetry} className="m-4 py-6" /> : null}
    </TableCard>
  )
}
