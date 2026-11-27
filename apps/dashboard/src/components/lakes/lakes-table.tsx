import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import type { LakeSummary } from '@/api/hooks/lakes'
import { ContentStatus } from '@/components/content/content-status'
import { contentStatus, type ContentState } from '@/components/content/content-status-state'
import { TableCard, TableHead, WIDE_CELL } from '@/components/table-card'
import { copy } from '@/lib/copy'
import { lakePath } from '@/lib/lakes'
import { relativeTime } from '@/lib/relative-time'

interface LakesTableProps {
  slug: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  items: LakeSummary[]
}

/** What a lake without a title shows in the Title column: a gap, said as one. */
const NO_TITLE = '—'

/**
 * A lake's status, in the list's words. `changed` says what it means in full,
 * as the editor does: "Changed" alone could be about the copies, which change
 * and publish on their own.
 */
function Status({ status }: { status: ContentState }) {
  return (
    <ContentStatus status={status} label={status === 'changed' ? copy.lakes.changed : undefined} />
  )
}

/**
 * Every data lake in the environment, as a table in a card (spec §8.1): what
 * each is called by sites and on screen, where it stands, and when it last
 * changed.
 *
 * No field count (spec §16): the listing does not carry one, and a count read
 * by opening every lake would be a request per row for a number nobody chooses
 * a lake by.
 *
 * The phone rule the Components table follows: below 640 px the header row
 * and the Title, Status and Updated cells go, and the name cell carries them
 * on one muted line.
 */
export function LakesTable({ slug, urlEnv, items }: LakesTableProps) {
  return (
    <TableCard>
      <table className="w-full text-left text-sm">
        <caption className="sr-only">{copy.lakes.title}</caption>
        <TableHead className="text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Name
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Title
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Status
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Updated
            </th>
          </tr>
        </TableHead>
        <tbody className="divide-y">
          {items.map((item) => {
            const status = contentStatus(item)
            const title = item.title ?? NO_TITLE
            const updated = (
              <time dateTime={item.updatedAt} title={item.updatedAt}>
                {relativeTime(item.updatedAt)}
              </time>
            )
            return (
              <tr key={item.name}>
                <td className="px-4 py-3">
                  {/* Mono, because the name is what a site loads the lake by —
                      the file the SDK asks for — rather than a label. */}
                  <Link
                    to={lakePath(slug, item.name)}
                    search={{ env: urlEnv }}
                    className="rounded-sm font-mono font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    {item.name}
                  </Link>
                  <p
                    data-testid="stacked"
                    className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground sm:hidden"
                  >
                    <span>{title}</span>
                    <span aria-hidden="true">·</span>
                    <Status status={status} />
                    <span aria-hidden="true">·</span>
                    {updated}
                  </p>
                </td>
                <td className={WIDE_CELL}>
                  {item.title ?? <span className="text-muted-foreground">{NO_TITLE}</span>}
                </td>
                <td className={WIDE_CELL}>
                  <Status status={status} />
                </td>
                <td className={cn(WIDE_CELL, 'whitespace-nowrap text-muted-foreground')}>
                  {updated}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </TableCard>
  )
}
