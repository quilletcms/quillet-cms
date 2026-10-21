import { cn } from 'cn'
import { Badge } from '@/components/ui/badge'
import { TableCard, TableHead, WIDE_CELL } from '@/components/table-card'
import { formatBytes } from '@/lib/format-bytes'
import { extensionOf } from '@/lib/mime'
import { relativeTime } from '@/lib/relative-time'
import { LoadMore, type AssetListProps } from './asset-grid'
import { isPrivate } from './asset-meta'
import { PreviewFileButton } from './preview-file-button'

/**
 * A cell only a wide window draws. Below 640 px the row is stacked instead —
 * the name, then the type, size, dimensions and date on one muted line (spec
 * §3.6) — and the name cell carries that line itself, as the content index's
 * does.
 */
const WIDE = cn(WIDE_CELL, 'text-on-muted')

/** The dimensions, or `null` for a file that has none to state. */
function dimensionsOf(asset: AssetListProps['assets'][number]): string | null {
  return asset.width !== null && asset.height !== null ? `${asset.width} × ${asset.height}` : null
}

/**
 * The same files as rows (spec §9.1): for a library somebody scans by name
 * or sorts in their head by date, where a wall of thumbnails is slower than a
 * column. The name is the same button the tile is, so the sheet opens the
 * same way from either layout, and the Preview button the tile wears over its
 * picture sits at the end of the name cell.
 *
 * An index table in a card (spec §3.5), with a muted header row.
 */
export function AssetTable({ assets, onOpen, onPreview, busy, ...paging }: AssetListProps) {
  return (
    <div className="flex flex-col gap-4">
      <TableCard className={cn('transition-opacity', busy && 'opacity-60')}>
        <table aria-busy={busy || undefined} className="w-full text-left text-sm">
          <caption className="sr-only">Files</caption>
          {/* The header is tinted and the rows tint on hover, so every muted
              line in this table is on a muted surface: `text-on-muted`
              throughout (styles.css carries the measurement). */}
          <TableHead className="text-on-muted">
            <tr>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Type
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Size
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Dimensions
              </th>
              <th scope="col" className="px-4 py-2.5 font-medium">
                Uploaded
              </th>
            </tr>
          </TableHead>
          <tbody className="divide-y">
            {assets.map((asset) => {
              const dimensions = dimensionsOf(asset)
              const uploaded = (
                <time dateTime={asset.createdAt} title={asset.createdAt}>
                  {relativeTime(asset.createdAt)}
                </time>
              )
              return (
                <tr key={asset.id} className="group/file hover:bg-muted/50">
                  <td className="px-4 py-3">
                    {/* In the name cell rather than a column of its own, so a
                        phone, which draws only this cell, keeps it too. */}
                    <div className="flex items-start gap-2">
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onOpen(asset)}
                          className="rounded text-left font-medium outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                        >
                          {asset.name}
                          {isPrivate(asset) ? (
                            <Badge variant="secondary" className="ml-2">
                              Private
                            </Badge>
                          ) : null}
                        </button>
                        {/* On a phone, the columns that are not drawn, on one
                            muted line under the name — outside the button, so
                            its name stays the file's. A file with no
                            dimensions leaves them out rather than spelling a
                            dash in a sentence. */}
                        <p
                          data-testid="stacked"
                          className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-on-muted tabular-nums sm:hidden"
                        >
                          <span>{extensionOf(asset)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatBytes(asset.size)}</span>
                          {dimensions === null ? null : (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{dimensions}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          {uploaded}
                        </p>
                      </div>
                      {onPreview ? (
                        <PreviewFileButton asset={asset} onPreview={onPreview} className="-my-1" />
                      ) : null}
                    </div>
                  </td>
                  <td className={WIDE}>{extensionOf(asset)}</td>
                  <td className={cn(WIDE, 'tabular-nums')}>{formatBytes(asset.size)}</td>
                  <td className={cn(WIDE, 'tabular-nums')}>{dimensions ?? '—'}</td>
                  <td className={cn(WIDE, 'whitespace-nowrap')}>{uploaded}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </TableCard>
      <LoadMore {...paging} />
    </div>
  )
}
