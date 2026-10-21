import { useId, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { usePerson } from '@/api/hooks/auth'
import { promotionQuery, promotionsQuery } from '@/api/hooks/promotion'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { author } from '@/lib/author'
import { copy } from '@/lib/copy'
import type { PromotionSummaryView } from '@/api/hooks/promotion'

interface RecentPromotionsProps {
  slug: string
  /** The environment records are listed *into* — the audit route's own `env`. */
  to: string
  /**
   * That environment's name, which is what the heading says (spec §5.6): the
   * header's switcher and the To select show "Prod", so a heading saying
   * "prod" would read as a different thing.
   */
  toName: string
}

/**
 * What has been promoted into this environment lately (§9.7).
 *
 * Open by default, because it answers the question somebody arrives with:
 * "has this already been promoted?" A panel that had to be opened to answer
 * it would be a panel nobody opens. Under the comparison rather than above it
 * (spec §5.6), so the setup and its result read as one piece. A card
 * like every other block on an index page (spec §3.5, §5.6), its title the
 * card's header row; the title is still the button that folds it.
 *
 * The listing carries summaries only — ten records cost ten small rows — so a
 * record's entries are fetched when a row is opened and not before.
 */
export function RecentPromotions({ slug, to, toName }: RecentPromotionsProps) {
  const [open, setOpen] = useState(true)
  const [viewing, setViewing] = useState<string | null>(null)
  const panelId = useId()
  const promotions = useQuery(promotionsQuery(slug, to))
  const me = usePerson()

  const title = copy.promote.recentInto(toName)

  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border bg-card">
      <h2>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          className="flex w-full items-center gap-2 px-5 py-3 text-left text-sm font-semibold outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <ChevronDown aria-hidden="true" className="size-4" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-4" />
          )}
          {title}
        </button>
      </h2>

      <div id={panelId} hidden={!open} className="border-t px-5 py-4">
        {promotions.isPending ? (
          <LoadingState label="Loading the recent promotions" rows={3} />
        ) : promotions.isError ? (
          <ErrorState error={promotions.error} onRetry={() => void promotions.refetch()} />
        ) : promotions.data.items.length === 0 ? (
          <EmptyState
            title={copy.promote.noPromotionsYet}
            description={copy.promote.promotionsListedHere(toName)}
            className="border-0 py-6"
          />
        ) : (
          <ul className="flex flex-col divide-y">
            {promotions.data.items.map((record) => (
              <li key={record.id}>
                <button
                  type="button"
                  className="flex w-full flex-wrap items-center gap-2 px-1 py-2 text-left text-sm outline-none hover:bg-muted/40 focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => setViewing(record.id)}
                >
                  <Line record={record} me={me?.id} />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <RecordSheet
        slug={slug}
        to={to}
        title={title}
        id={viewing}
        onOpenChange={(next) => {
          if (!next) setViewing(null)
        }}
      />
    </section>
  )
}

/** A separator between the facts of one row, which is never read out. */
function Dot() {
  return (
    <span aria-hidden="true" className="text-muted-foreground">
      ·
    </span>
  )
}

/**
 * One record as a line (§9.7).
 *
 * A clone says its source and its size instead of counts: it copied an
 * environment rather than a selection, and "3 410 added" would be a true
 * sentence that reads as if somebody had chosen 3 410 documents.
 */
function Line({ record, me }: { record: PromotionSummaryView; me: string | undefined }) {
  return (
    <>
      <time dateTime={record.at} title={record.at} className="tabular-nums">
        {copy.promote.at(record.at)}
      </time>
      <Dot />
      <span>{author(record.actor, me)}</span>
      {record.kind === 'clone' ? (
        <>
          <Dot />
          <span>{copy.promote.clonedFrom(record.from, record.counts.created)}</span>
        </>
      ) : (
        <>
          <Dot />
          <span>
            from <span className="font-mono text-xs">{record.from}</span>
          </span>
          <Dot />
          <span className="text-muted-foreground">
            {copy.promote.promotionCounts(record.counts)}
          </span>
          {record.publish ? (
            <>
              <Dot />
              <span className="text-muted-foreground">published</span>
            </>
          ) : null}
        </>
      )}
    </>
  )
}

/** One record's entries, in the list shape §9.5's results use. */
function RecordSheet({
  slug,
  to,
  title,
  id,
  onOpenChange,
}: {
  slug: string
  to: string
  /** The panel's own heading, so the sheet is named what opened it. */
  title: string
  id: string | null
  onOpenChange: (open: boolean) => void
}) {
  const record = useQuery({ ...promotionQuery(slug, to, id ?? ''), enabled: id !== null })

  return (
    <Sheet open={id !== null} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>
            {record.data ? `${record.data.message} · from ${record.data.from}` : to}
          </SheetDescription>
        </SheetHeader>

        {record.isPending ? (
          <LoadingState label="Loading the promotion" rows={3} className="p-4" />
        ) : record.isError ? (
          <ErrorState error={record.error} onRetry={() => void record.refetch()} className="m-4" />
        ) : (
          <ul className="divide-y border-t">
            {record.data.entries.map((entry) => (
              <li
                key={`${entry.key}@${entry.locale}`}
                className="flex flex-wrap items-center gap-3 px-4 py-2 text-sm"
              >
                <span className="font-mono text-xs break-all">
                  {`${entry.key} (${entry.locale})`}
                </span>
                <span className="ml-auto text-muted-foreground">
                  {copy.promote.outcome(entry.status)}
                </span>
                {entry.published ? (
                  <Badge variant="secondary">{copy.promote.published}</Badge>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  )
}
