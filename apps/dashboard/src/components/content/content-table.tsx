import { Link } from '@tanstack/react-router'
import { Badge } from '@/components/ui/badge'
import { KIND_LABEL } from '@/lib/content-kind'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { relativeTime } from '@/lib/relative-time'
import { componentPath, documentPath } from '@/lib/tree'
import type { ContentRow, SortDir, SortKey } from './content-rows'

/** The columns of spec §5.2, and which of them a click can order by. */
const COLUMNS: { key: SortKey | null; label: string }[] = [
  { key: 'title', label: 'Title' },
  { key: 'key', label: 'Key' },
  { key: null, label: 'Locales' },
  { key: null, label: 'Type' },
  { key: 'version', label: 'Version' },
  { key: 'updatedAt', label: 'Updated' },
  { key: 'createdAt', label: 'Created' },
]

interface ContentTableProps {
  rows: readonly ContentRow[]
  slug: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  sort: SortKey
  dir: SortDir
  onSort: (sort: SortKey, dir: SortDir) => void
  /** What the caption says is on screen, for a reader who cannot see it. */
  caption: string
}

/**
 * Everything the environment holds, as one table (spec §5).
 *
 * A plain `<table>` like the components library's, rather than a grid of divs:
 * the columns are a real table's — a value per row per column — and the
 * semantics come free.
 */
export function ContentTable({
  rows,
  slug,
  urlEnv,
  sort,
  dir,
  onSort,
  caption,
}: ContentTableProps) {
  return (
    <div className="overflow-x-auto rounded-lg border">
      <table aria-label="Content" className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            {COLUMNS.map((column) => (
              <SortHeader
                key={column.label}
                column={column}
                sort={sort}
                dir={dir}
                onSort={onSort}
              />
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row key={row.key} row={row} slug={slug} urlEnv={urlEnv} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface SortHeaderProps {
  column: { key: SortKey | null; label: string }
  sort: SortKey
  dir: SortDir
  onSort: (sort: SortKey, dir: SortDir) => void
}

function SortHeader({ column, sort, dir, onSort }: SortHeaderProps) {
  if (column.key === null) return <th className="px-3 py-2 font-medium">{column.label}</th>
  const key = column.key
  const on = sort === key
  return (
    // `aria-sort` on the cell and the button inside it: the cell is what
    // carries the state, and the button is what changes it.
    <th
      aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className="px-3 py-2"
    >
      <button
        type="button"
        className="rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        // A second press on the column you are already on turns it round
        // rather than doing the same sort again.
        onClick={() => onSort(key, on && dir === 'desc' ? 'asc' : 'desc')}
      >
        {column.label}
        {on ? <span aria-hidden="true">{dir === 'asc' ? ' ↑' : ' ↓'}</span> : null}
      </button>
    </th>
  )
}

function Row({ row, slug, urlEnv }: { row: ContentRow; slug: string; urlEnv: string | undefined }) {
  // A schema's editor is the builder (§5.3); everything else opens in the
  // document editor.
  const href =
    row.kind === 'schema'
      ? componentPath(slug, row.key.slice(SCHEMAS_SEGMENT.length + 1))
      : documentPath(slug, row.key)
  return (
    <tr className="border-t">
      <td className="px-3 py-2">{row.title ?? <span className="text-muted-foreground">—</span>}</td>
      <td className="px-3 py-2">
        <Link
          to={href}
          search={{ env: urlEnv }}
          className="rounded-sm font-mono text-xs underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {row.key}
        </Link>
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        {row.locales.join(', ')}
        {/* The count in the cell and the names in its tooltip: a project with
            nine locales would otherwise turn this column into a paragraph. */}
        {row.missing.length > 0 ? (
          <span
            title={`Missing: ${row.missing.join(', ')}`}
          >{` · ${row.missing.length} missing`}</span>
        ) : null}
      </td>
      <td className="px-3 py-2">
        <span className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{KIND_LABEL[row.kind]}</Badge>
          {row.component === null ? null : (
            <span className="font-mono text-xs text-muted-foreground">{row.component}</span>
          )}
        </span>
      </td>
      <td className="px-3 py-2 font-mono text-xs">
        {row.version === null ? '—' : `v${row.version}`}
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        <time dateTime={row.updatedAt} title={row.updatedAt}>
          {relativeTime(row.updatedAt)}
        </time>
      </td>
      <td className="px-3 py-2 text-xs text-muted-foreground">
        <time dateTime={row.createdAt} title={row.createdAt}>
          {relativeTime(row.createdAt)}
        </time>
      </td>
    </tr>
  )
}
