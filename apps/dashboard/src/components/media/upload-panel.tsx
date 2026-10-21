import { useId } from 'react'
import { cn } from 'cn'
import { Button, buttonVariants } from '@/components/ui/button'
import type { AssetView } from '@/api/hooks/assets'
import type { UploadRow, UploadStatus } from './use-upload-queue'

interface UploadPanelProps {
  rows: UploadRow[]
  summary: string
  onDismiss: (id: string) => void
  onRetry: (id: string) => void
  onUseExisting: (id: string) => void
  /** Opens the existing file's details. Absent where there is nowhere to open them. */
  onReview?: (asset: AssetView) => void
  /**
   * Where to review the file instead of a handler: rendered as a link that
   * opens elsewhere. For the picker, which is a dialog inside an editor — a
   * sheet on top of it would stack two dialogs and lose somebody's place in
   * the draft underneath.
   */
  reviewHref?: (asset: AssetView) => string
}

/**
 * What a row says about itself (spec §9.2).
 *
 * Neither a failed row nor one waiting for a decision is here: the sentence is
 * the API's own, under the file, and a state word beside it would only say
 * less than the sentence already does.
 */
const STATE: Record<Exclude<UploadStatus, 'failed' | 'mismatch'>, string> = {
  queued: 'Waiting',
  uploading: 'Uploading',
  done: 'Uploaded',
  duplicate: 'Already in this project',
}

/**
 * The queue, pinned above the grid: one row per file, a bar, and its state.
 *
 * The count is the live region and the rows are not, for the reason the
 * schema problems list gives: "3 of 5 uploaded" is what changes and what is
 * worth hearing; a bar moving from 41 to 42 per cent is not. A refusal is
 * `role="alert"` on its own row, so it interrupts once and stays where the
 * file is (spec §9.2, §9.4).
 *
 * Every button is named by its file. Ten rows mean ten "Dismiss" and up to ten
 * "Retry", and a row waiting for a decision offers three more — the existing
 * file, a review of it, and a cancel. A list of identically named buttons is a
 * list nobody can navigate by name, so the accessible name always carries the
 * file while the visible word stays the short one.
 */
export function UploadPanel({
  rows,
  summary,
  onDismiss,
  onRetry,
  onUseExisting,
  onReview,
  reviewHref,
}: UploadPanelProps) {
  const headingId = useId()
  if (rows.length === 0) return null
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl border p-4">
      <div className="flex items-center justify-between gap-3">
        <h2 id={headingId} className="text-sm font-medium">
          Uploads
        </h2>
        <p
          role="status"
          aria-live="polite"
          aria-label="Upload progress"
          className="text-xs text-muted-foreground tabular-nums"
        >
          {summary}
        </p>
      </div>
      <ul className="flex flex-col gap-3">
        {rows.map((row) => {
          // Read off the row once, so the review handler below closes over a
          // file rather than over a property TypeScript has to be told about.
          const existing = row.existing
          return (
            <li key={row.id} aria-label={row.name} className="flex flex-col gap-1.5">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-sm" title={row.name}>
                  {row.name}
                </span>
                {row.status === 'failed' || row.status === 'mismatch' ? null : (
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {STATE[row.status]}
                  </span>
                )}
                {row.status === 'mismatch' && existing ? (
                  <>
                    {/* Outline: the page's one primary is Upload files
                        (spec §4), and this settles one row of the queue. */}
                    <Button
                      size="sm"
                      variant="outline"
                      aria-label={`Use existing ${existing.visibility} file for ${row.name}`}
                      onClick={() => onUseExisting(row.id)}
                    >
                      {`Use existing ${existing.visibility} file`}
                    </Button>
                    {/* Only where somebody has somewhere to open the file: an
                        offer that goes nowhere is worse than no offer. A
                        handler where the details open on this screen, a link
                        where they only open on another one — and a link is a
                        link, so it keeps the middle-click and the copy-address
                        a button would have taken away. */}
                    {onReview ? (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Review visibility of ${row.name}`}
                        onClick={() => onReview(existing)}
                      >
                        Review file visibility
                      </Button>
                    ) : reviewHref ? (
                      <a
                        className={buttonVariants({ size: 'sm', variant: 'outline' })}
                        aria-label={`Review visibility of ${row.name}`}
                        href={reviewHref(existing)}
                        target="_blank"
                        rel="noopener"
                      >
                        Review file visibility
                      </a>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Cancel ${row.name}`}
                      onClick={() => onDismiss(row.id)}
                    >
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    {row.retryable ? (
                      <Button
                        size="sm"
                        variant="outline"
                        aria-label={`Retry ${row.name}`}
                        onClick={() => onRetry(row.id)}
                      >
                        Retry
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Dismiss ${row.name}`}
                      onClick={() => onDismiss(row.id)}
                    >
                      Dismiss
                    </Button>
                  </>
                )}
              </div>
              {row.status === 'failed' || row.status === 'mismatch' ? (
                <p role="alert" className="text-sm text-destructive">
                  {row.message}
                </p>
              ) : (
                <div
                  role="progressbar"
                  aria-label={`Uploading ${row.name}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={row.progress}
                  className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className={cn(
                      'h-full rounded-full transition-[width] duration-200',
                      // A finished bar is a full-width rule at full strength, and
                      // a panel of ten of them reads as ten emphatic lines with
                      // the one row that still needs somebody lost among them.
                      // What is moving keeps the weight; what is done recedes to
                      // its word.
                      row.status === 'done' || row.status === 'duplicate'
                        ? 'bg-primary/25'
                        : 'bg-primary',
                    )}
                    style={{ width: `${row.progress}%` }}
                  />
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
