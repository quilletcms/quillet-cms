import { Banner } from '@/components/states/banner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { PromoteResult, PromotionRun } from '@/api/hooks/promotion'

interface PromoteResultsProps {
  run: PromotionRun
  to: string
  onCompareAgain: () => void
}

/**
 * How far a promotion got, and what it did (§9.5).
 *
 * A selection of at most 500 is one request and this is a list; a larger one is
 * chunked, and then the progressbar is the only honest thing on screen while it
 * runs — "Promoting" with no number would be a spinner over an operation that
 * is committing transactions one after another.
 *
 * A refused run still has a result list, and that is the point of it. The
 * chunks before the refusal committed, so the screen says where it stopped and
 * then lists exactly what landed: nothing is claimed that did not happen, and
 * nothing that happened is left for somebody to discover later.
 */
export function PromoteResults({ run, to, onCompareAgain }: PromoteResultsProps) {
  const heading = copy.promote.promotedInto(run.results.length, to)

  return (
    <div className="flex flex-col gap-3">
      {run.state === 'running' ? (
        <div
          role="progressbar"
          aria-label={copy.promote.promotingOf(run.done, run.total)}
          aria-valuenow={run.done}
          aria-valuemin={0}
          aria-valuemax={run.total}
          className="flex flex-col gap-1.5"
        >
          <p className="text-sm whitespace-nowrap text-muted-foreground tabular-nums">
            {copy.promote.promotingOf(run.done, run.total)}
          </p>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className="h-full bg-primary transition-[width]"
              style={{ width: `${run.total === 0 ? 0 : (run.done / run.total) * 100}%` }}
            />
          </div>
        </div>
      ) : null}

      {/* Where a chunked run stopped, above the list of what it managed. An
          error banner, so it interrupts: the screen below it is a partial
          success, which is the one outcome nobody expects to read. */}
      {run.state === 'refused' && run.results.length > 0 ? (
        <Banner tone="error">
          {copy.promote.stoppedAt(
            run.chunk,
            run.chunks,
            run.results.length,
            run.total - run.results.length,
          )}
        </Banner>
      ) : null}

      {run.results.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            {/* The heading alone in the region: a list of five hundred rows
                inside one would be read out five hundred rows at a time. */}
            <div role="status">
              <h2 className="font-heading text-lg font-semibold">{heading}</h2>
            </div>
            {run.state === 'done' ? (
              <Button type="button" variant="outline" size="sm" onClick={onCompareAgain}>
                {copy.promote.compareAgain}
              </Button>
            ) : null}
          </div>

          <ul
            aria-label={heading}
            aria-live="polite"
            className="divide-y overflow-hidden rounded-xl border"
          >
            {run.results.map((result) => (
              <Row key={`${result.key}@${result.locale}`} result={result} />
            ))}
          </ul>
        </>
      ) : null}
    </div>
  )
}

/** One entry and what it did, in the row shape the table uses for a key. */
function Row({ result }: { result: PromoteResult }) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
      <span className="font-mono text-xs break-all">{`${result.key} (${result.locale})`}</span>
      <span className="ml-auto text-muted-foreground">{copy.promote.outcome(result.status)}</span>
      {result.publishStatus === 'published' ? (
        <Badge variant="secondary">{copy.promote.published}</Badge>
      ) : null}
    </li>
  )
}
