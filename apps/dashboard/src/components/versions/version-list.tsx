import { EmptyState } from '@/components/states/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { relativeTime } from '@/lib/relative-time'
import type { components } from '@/api/schema'

type VersionView = components['schemas']['VersionView']

/**
 * Who made a version, in terms the person reading has.
 *
 * `createdBy` is a reference the API writes for machines — `user:<id>` or
 * `key:<keyId>` — and an id on screen tells nobody anything. The signed-in
 * person is "you", a CLI or CI write is named by the key id that did it, which
 * is the string the keys screen shows beside its name, and anything else stays
 * as it arrived rather than being guessed at.
 */
function author(createdBy: string, me: string | undefined): string {
  if (me && createdBy === `user:${me}`) return 'you'
  const [kind, ...rest] = createdBy.split(':')
  const id = rest.join(':')
  if (kind === 'key' && id) return `key ${id}`
  if (kind === 'user' && id) return `user ${id}`
  return createdBy
}

interface VersionListProps {
  /** Newest first, as the API serves them. */
  versions: VersionView[]
  /** The signed-in person's id, so their own writes read as "you". */
  me: string | undefined
  /** Puts version `number` on screen — `?version=n` on the same document. */
  onView: (number: number) => void
  /** The version already being looked at, if any. */
  viewing?: number
}

/**
 * A document's history (spec §9.1).
 *
 * A list rather than a table: every row is one event with one action, and the
 * columns of a table would be three of them empty most of the time — most
 * versions have no message and only one is ever live.
 *
 * The **Published** badge marks the interval that is current, which is why it
 * needs both halves of the pair: a version with a `publishedAt` and an
 * `unpublishedAt` was live once and is not now, and marking it would be
 * describing history as if it were the present.
 */
export function VersionList({ versions, me, onView, viewing }: VersionListProps) {
  // A document with no history is one the API has a row for and no content in:
  // a write that failed halfway, or a document created and never saved. Rare,
  // and a blank panel would leave a person wondering whether the sheet broke.
  if (versions.length === 0) {
    return (
      <EmptyState
        title="No versions yet"
        description="This document has not been saved yet."
        className="m-4 border-0 py-6"
      />
    )
  }

  return (
    <ul className="flex flex-col">
      {versions.map((version) => {
        const live = version.publishedAt !== null && version.unpublishedAt === null
        return (
          <li
            key={version.number}
            aria-current={version.number === viewing ? 'true' : undefined}
            className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0 [&[aria-current]]:bg-muted"
          >
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium tabular-nums">v{version.number}</span>
              {live ? <Badge variant="secondary">Published</Badge> : null}
              <time
                dateTime={version.createdAt}
                title={version.createdAt}
                className="ml-auto text-xs text-muted-foreground"
              >
                {relativeTime(version.createdAt)}
              </time>
            </div>

            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-xs text-muted-foreground">
                <span>{author(version.createdBy, me)}</span>
                {version.message === null ? null : (
                  <span className="mt-0.5 block text-foreground">{version.message}</span>
                )}
              </p>
              <Button variant="outline" size="xs" onClick={() => onView(version.number)}>
                View
              </Button>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
