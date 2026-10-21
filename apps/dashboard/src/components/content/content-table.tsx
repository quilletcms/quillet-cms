import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import { Badge } from '@/components/ui/badge'
import { KIND_LABEL } from '@/lib/content-kind'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { relativeTime } from '@/lib/relative-time'
import { componentPath, documentPath } from '@/lib/tree'
import type { ContentRow } from './content-rows'
import { ContentStatus } from './content-status'
import { contentStatus } from './content-status-state'

/**
 * The columns of spec §5.2. None of them sorts on a click any more: the order
 * is the Sort by select's, because three of the five sorts (Key, Version,
 * Created) no longer have a column to click.
 */
const COLUMNS = ['Title', 'Type', 'Status', 'Locales', 'Updated'] as const

/**
 * A cell only a wide window draws. Below 640 px the row is stacked instead —
 * the title, then the key, status and date on one muted line (spec §3.6) — and
 * the title cell carries that line itself.
 */
const WIDE = 'hidden px-4 py-3 sm:table-cell'

interface ContentTableProps {
  rows: readonly ContentRow[]
  slug: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  /** What the caption says is on screen, for a reader who cannot see it. */
  caption: string
}

/**
 * Everything the environment holds, as one table in a card (spec §3.5, §5.2).
 *
 * A plain `<table>` like the components library's, rather than a grid of divs:
 * the columns are a real table's — a value per row per column — and the
 * semantics come free.
 */
export function ContentTable({ rows, slug, urlEnv, caption }: ContentTableProps) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table aria-label="Content" className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="hidden border-b bg-muted/40 text-xs text-muted-foreground sm:table-header-group">
          <tr>
            {COLUMNS.map((label) => (
              <th
                key={label}
                className={cn('px-4 py-2.5 font-medium', label === 'Updated' && 'text-right')}
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map((row) => (
            <Row key={row.key} row={row} slug={slug} urlEnv={urlEnv} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Row({ row, slug, urlEnv }: { row: ContentRow; slug: string; urlEnv: string | undefined }) {
  // A component definition has no title of its own to show, and a dash for
  // every one of them said nothing: its name is what the builder, the tree and
  // every `$ref` call it (spec §5.2).
  const name = row.kind === 'schema' ? row.key.slice(SCHEMAS_SEGMENT.length + 1) : null
  // A schema's editor is the builder (§5.3); everything else opens in the
  // document editor.
  const href = name === null ? documentPath(slug, row.key) : componentPath(slug, name)
  // Untitled, the key is the title, as quick open has it: a link has to be
  // called something, and the key is the one thing every row has.
  const title = row.title ?? name
  const status = contentStatus(row)
  const updated = (
    <time dateTime={row.updatedAt} title={row.updatedAt}>
      {relativeTime(row.updatedAt)}
    </time>
  )
  return (
    <tr>
      <td className="px-4 py-3">
        <Link
          to={href}
          search={{ env: urlEnv }}
          className={cn(
            'rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50',
            title === null && 'font-mono text-xs',
          )}
        >
          {title ?? row.key}
        </Link>
        {/* The key under the title; on a phone, the status and the date join
            it on the same line, since their columns are not drawn there. An
            untitled row's key is already its link, so on a wide window this
            line would be empty and is not drawn at all. */}
        <p
          className={cn(
            'mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground',
            title === null && 'sm:hidden',
          )}
        >
          {title === null ? null : <span className="font-mono">{row.key}</span>}
          {title === null ? null : (
            <span aria-hidden="true" className="sm:hidden">
              ·
            </span>
          )}
          <span className="sm:hidden">
            <ContentStatus status={status} />
          </span>
          <span aria-hidden="true" className="sm:hidden">
            ·
          </span>
          <span className="sm:hidden">{updated}</span>
        </p>
      </td>
      <td className={WIDE}>
        <span className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{KIND_LABEL[row.kind]}</Badge>
          {row.component === null ? null : (
            <span className="font-mono text-xs text-muted-foreground">{row.component}</span>
          )}
        </span>
      </td>
      <td className={WIDE}>
        <ContentStatus status={status} />
      </td>
      <td className={cn(WIDE, 'text-xs text-muted-foreground')}>
        {row.locales.join(', ')}
        {/* The count in the cell and the names in its tooltip: a project with
            nine locales would otherwise turn this column into a paragraph.
            Only when something is missing, so a complete row says nothing. */}
        {row.missing.length > 0 ? (
          <span
            title={`Missing: ${row.missing.join(', ')}`}
          >{` · ${row.missing.length} missing`}</span>
        ) : null}
      </td>
      <td className={cn(WIDE, 'text-right text-xs whitespace-nowrap text-muted-foreground')}>
        {updated}
      </td>
    </tr>
  )
}
