import { cn } from 'cn'
import { Badge } from '@/components/ui/badge'
import { formatBytes } from '@/lib/format-bytes'
import { extensionOf } from '@/lib/mime'
import { relativeTime } from '@/lib/relative-time'
import { LoadMore, type AssetListProps } from './asset-grid'
import { isPrivate } from './asset-meta'

/**
 * The same files as rows (spec §9.1): for a library somebody scans by name
 * or sorts in their head by date, where a wall of thumbnails is slower than a
 * column. The name is the same button the tile is, so the sheet opens the
 * same way from either layout.
 */
export function AssetTable({ assets, onOpen, busy, ...paging }: AssetListProps) {
  return (
    <div className="flex flex-col gap-4">
      <div
        className={cn('overflow-x-auto rounded-xl border transition-opacity', busy && 'opacity-60')}
      >
        <table aria-busy={busy || undefined} className="w-full text-left text-sm">
          <caption className="sr-only">Files</caption>
          {/* The header is tinted and the rows tint on hover, so every muted
              line in this table is on a muted surface: `text-on-muted`
              throughout (styles.css carries the measurement). */}
          <thead className="border-b bg-muted/40 text-xs text-on-muted">
            <tr>
              <th scope="col" className="px-4 py-2 font-medium">
                Name
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Type
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Size
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Dimensions
              </th>
              <th scope="col" className="px-4 py-2 font-medium">
                Uploaded
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {assets.map((asset) => (
              <tr key={asset.id} className="hover:bg-muted/50">
                <td className="px-4 py-2">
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
                </td>
                <td className="px-4 py-2 text-on-muted">{extensionOf(asset)}</td>
                <td className="px-4 py-2 text-on-muted tabular-nums">{formatBytes(asset.size)}</td>
                <td className="px-4 py-2 text-on-muted tabular-nums">
                  {asset.width !== null && asset.height !== null
                    ? `${asset.width} × ${asset.height}`
                    : '—'}
                </td>
                <td className="px-4 py-2 whitespace-nowrap text-on-muted">
                  <time dateTime={asset.createdAt} title={asset.createdAt}>
                    {relativeTime(asset.createdAt)}
                  </time>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <LoadMore {...paging} />
    </div>
  )
}
