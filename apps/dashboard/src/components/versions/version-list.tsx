import { EmptyState } from '@/components/states/empty-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { author } from '@/lib/author'
import { relativeTime } from '@/lib/relative-time'
import type { components } from '@/api/schema'

type VersionView = components['schemas']['VersionView']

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
                // The row being viewed is `bg-muted`, so both secondary lines
                // in it are text on a muted surface (styles.css).
                className="ml-auto text-xs text-on-muted"
              >
                {relativeTime(version.createdAt)}
              </time>
            </div>

            <div className="flex items-start gap-2">
              <p className="min-w-0 flex-1 text-xs text-on-muted">
                <span>{author(version.createdBy, me)}</span>
                {version.message === null ? null : (
                  <span className="mt-0.5 block text-foreground">{version.message}</span>
                )}
                {/*
                  Where the bytes came from, for the one kind of version whose
                  author does not say it (§9.9): a promotion is written by the
                  person who pressed Promote, in an environment they were not
                  looking at, out of a version this history has no other record
                  of. The field is already on the wire (§3.3), so this is two
                  sentences and nothing else.
                */}
                {version.promotedFrom === null ? null : (
                  <span className="mt-0.5 block">
                    {version.promotedFrom.kind === 'clone'
                      ? `Cloned from ${version.promotedFrom.env} (v${version.promotedFrom.version})`
                      : `Promoted from ${version.promotedFrom.env} (v${version.promotedFrom.version})`}
                  </span>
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
