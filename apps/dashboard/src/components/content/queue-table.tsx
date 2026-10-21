import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import { Badge } from '@/components/ui/badge'
import { folderOf } from '@/lib/key'
import { relativeTime } from '@/lib/relative-time'
import { documentPath } from '@/lib/tree'
import type { WorkQueueItem } from '@/api/hooks/work-queue'

const STATE_LABEL: Record<WorkQueueItem['state'], string> = {
  source: 'Source',
  missing: 'Missing',
  partial: 'Partial',
  translated: 'Translated',
}

/**
 * A cell: padded like the content index's on a wide window, and on a phone
 * one item of the stacked row's muted line rather than a column (spec §3.6).
 */
const CELL = 'px-4 py-3 max-sm:p-0'

interface QueueTableProps {
  items: readonly WorkQueueItem[]
  slug: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  /** What the caption says is on screen, for a reader who cannot see it. */
  caption: string
}

/**
 * One row per locale that needs doing something about (spec §3).
 *
 * A row is a *locale of a key*, not a key: the work is in one locale, and a
 * row that collapsed them would send an editor to the wrong one. The link goes
 * straight to that locale — for a missing one, to the screen that offers to
 * start it, which is where the work is.
 *
 * The Status column is several badges rather than one word because
 * completeness, review and publication are three separate facts: a translated
 * entry can need review and still hold unpublished edits, and saying only the
 * first would hide the other two.
 *
 * In a card with a muted header row, as the content index is (spec §3.5). On a
 * phone each row stacks — the title, then everything else on one muted line
 * that wraps — by laying the row out rather than drawing it twice, so the
 * key's link is still the row's one link.
 */
export function QueueTable({ items, slug, urlEnv, caption }: QueueTableProps) {
  return (
    <div className="overflow-x-auto rounded-xl border bg-card">
      <table aria-label="Unfinished work" className="w-full text-left text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="border-b bg-muted/40 text-xs text-muted-foreground max-sm:hidden">
          <tr>
            <th className="px-4 py-2.5 font-medium">Title</th>
            <th className="px-4 py-2.5 font-medium">Key</th>
            <th className="px-4 py-2.5 font-medium">Locale</th>
            <th className="px-4 py-2.5 font-medium">Status</th>
            <th className="px-4 py-2.5 text-right font-medium">Updated</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {items.map((item) => (
            <Row key={`${item.key}@${item.locale}`} item={item} slug={slug} urlEnv={urlEnv} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Row({
  item,
  slug,
  urlEnv,
}: {
  item: WorkQueueItem
  slug: string
  urlEnv: string | undefined
}) {
  return (
    <tr className="max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-2 max-sm:gap-y-1 max-sm:px-4 max-sm:py-3 max-sm:text-xs max-sm:text-muted-foreground">
      <td className={cn(CELL, 'font-medium text-foreground max-sm:basis-full max-sm:text-sm')}>
        {item.title ?? <span className="text-muted-foreground">—</span>}
      </td>
      <td className={CELL}>
        <Link
          to={documentPath(slug, item.key)}
          // The locale the row is about, and the folder it sits in, so the
          // tree opens where the document is rather than at the root.
          search={{ env: urlEnv, locale: item.locale, prefix: folderOf(item.key) }}
          className="rounded-sm font-mono text-xs underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {item.key}
        </Link>
      </td>
      <td className={cn(CELL, 'font-mono text-xs')}>{item.locale}</td>
      <td className={CELL}>
        <span className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant={item.state === 'missing' || item.state === 'partial' ? 'outline' : 'secondary'}
          >
            {STATE_LABEL[item.state]}
          </Badge>
          {/* Only for a partial one: a count beside "Translated" would be a
              zero, and beside "Missing" it would be the whole document. */}
          {item.state === 'partial' ? (
            <span className="text-xs text-muted-foreground">
              {`${item.fallbacks.length} field${item.fallbacks.length === 1 ? '' : 's'} inherited`}
            </span>
          ) : null}
          {item.review ? (
            <Badge variant={item.review.needed ? 'outline' : 'secondary'}>
              {item.review.needed ? 'Needs review' : 'Reviewed'}
            </Badge>
          ) : null}
          <Publication item={item} />
        </span>
      </td>
      <td className={cn(CELL, 'text-right text-xs whitespace-nowrap text-muted-foreground')}>
        {item.updatedAt === null ? (
          '—'
        ) : (
          <time dateTime={item.updatedAt} title={item.updatedAt}>
            {relativeTime(item.updatedAt)}
          </time>
        )}
      </td>
    </tr>
  )
}

/**
 * Where this row stands with readers, in the editor's own words.
 *
 * `Draft` for something never published and `Live vN` plus `Unpublished
 * changes` for something that has moved on since — the same three sentences
 * `publish-controls.tsx` uses, so the list and the screen it sends somebody to
 * do not describe one document two ways. A locale with no row at all has no
 * publication state; the Missing badge beside it is the whole of what is true.
 */
function Publication({ item }: { item: WorkQueueItem }) {
  if (item.version === null) return null
  if (item.publishedVersion === null) {
    return <span className="text-xs text-muted-foreground">{`v${item.version} · Draft`}</span>
  }
  return (
    <span className="text-xs text-muted-foreground">
      {`v${item.version} · Live v${item.publishedVersion}`}
      {item.version === item.publishedVersion ? '' : ' · Unpublished changes'}
    </span>
  )
}
