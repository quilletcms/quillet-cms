import { useEffect, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { useUploadAsset, type AssetView } from '@/api/hooks/assets'
import { copy } from '@/lib/copy'
import { rowName } from './upload-checks'
import type { QueuedUpload } from './upload-dialog'

export type { QueuedUpload } from './upload-dialog'

/** How many files go up at once (spec §9.2): enough to fill a connection, few enough never to trip the limiter. */
const CONCURRENCY = 2

export type UploadStatus = 'queued' | 'uploading' | 'done' | 'duplicate' | 'mismatch' | 'failed'

export interface UploadRow {
  id: string
  file: File
  /** What the panel calls it — `rowName`'s answer, never an empty string. */
  name: string
  status: UploadStatus
  /** 0–100, what the bar shows. */
  progress: number
  /** Why it failed, under the file — or `null`. */
  message: string | null
  /** Whether trying the same file again could go differently. */
  retryable: boolean
  /**
   * The privacy the dialog chose for this row, fixed when `add()` copied it
   * off the `QueuedUpload` item — the dialog decides once, synchronously, when
   * Upload is clicked, so there is no live setting left to change out from
   * under a row already queued. `retry()` replays this value for free.
   */
  visibility?: 'public' | 'private'
  /**
   * The folder the dialog chose for this row, fixed when `add()` copied it off
   * the `QueuedUpload` item — the same capture-at-enqueue rule `visibility`
   * follows, and for the same reason: once Upload is clicked there is no live
   * folder choice left to redirect the rows still queued to wherever somebody
   * has since navigated.
   */
  folderId?: string | null
  /**
   * What the dialog's alt box held, fixed when `add()` created the row — the
   * same capture-at-enqueue rule `visibility` and `folderId` follow. `retry()`
   * replays it for free.
   */
  alt?: string
  /**
   * The file the project already holds with the other visibility, when the
   * row is waiting for a decision (`status: 'mismatch'`). Kept on the row so
   * "use the existing file" needs no second request.
   */
  existing?: AssetView
}

/**
 * What a 429 says: the API's envelope names the window, this names the fix.
 *
 * The delay is the one the answer carried rather than the one the spec was
 * written against. `Retry-After` is `ceil(window / 1000)` off the limiter's
 * real configuration, so "in a minute" is exactly right at the default
 * `ASSET_UPLOAD_RATE_LIMIT_WINDOW_MS=60000` and exactly wrong at any other
 * value — and telling somebody to come back in a minute when the window is ten
 * is telling them to fail again. With no header, the general sentence stands.
 */
export function tooManyMessage(retryAfterSeconds?: number): string {
  return `Too many uploads at once; try again ${inWords(retryAfterSeconds)}.`
}

/** A delay in seconds as a person would say it, rounded the safe way — up. */
function inWords(seconds: number | undefined): string {
  if (seconds === undefined) return 'in a minute'
  if (seconds < 60) {
    const whole = Math.ceil(seconds)
    return `in ${whole} second${whole === 1 ? '' : 's'}`
  }
  const minutes = Math.ceil(seconds / 60)
  return minutes === 1 ? 'in a minute' : `in ${minutes} minutes`
}

/** The sentence at the default window, which is the one spec §9.2 quotes. */
export const TOO_MANY = tooManyMessage()

let nextRow = 0

interface Options {
  slug: string
  /** Every file that landed — new or already here — as it lands. */
  onUploaded?: (asset: AssetView, existed: boolean) => void
  /**
   * A visibility the caller has already decided, which is therefore not a
   * question this queue may ask.
   *
   * It exists for the one answer the visibility mismatch offers: "use the file
   * the project already has". That file is, by construction, the file with the
   * *other* visibility — so for a caller pinned to `public` it is a private
   * file, and handing one back would be this queue quietly answering a
   * question with the one answer the caller said was not allowed. A Markdown
   * body holding a private file's signed URL works until the signature
   * expires, which is the failure the pin exists to prevent (§3.2).
   *
   * So a mismatch is a refusal here rather than a decision: the row fails with
   * the API's own sentence followed by `copy.privateNotInMarkdown`, carries no
   * `existing`, and therefore offers no button. Without the option the mismatch is what it has always been —
   * the Media page and the form field's picker still ask.
   */
  lockVisibility?: 'public'
}

/**
 * One queue for both ways in (spec §9.2): the button and a drop both `add`,
 * and the rows are what the panel draws.
 *
 * Two at a time, by a scheduler that runs at the three moments a slot can
 * change hands — a file added, a row retried, a request settled — rather than
 * from an effect watching the rows. The rows are held in a ref and mirrored
 * into state for rendering, so the scheduler reads what has already happened
 * instead of what the last render saw: a row is marked `uploading` in the same
 * breath as its request opens, which is what makes "two at a time" a fact
 * rather than a race against React's next commit.
 *
 * Nothing here refuses a file: the upload dialog is the gate, and the server's
 * verdict is placed under the file it is about — `fields.file` for a 422, the
 * envelope's `message` for a 413 or a 409, because on an upload there is only
 * one thing a refusal can be about.
 *
 * Every row on the wire owns an `AbortController`, so Dismiss and leaving the
 * page both stop the request rather than letting a file nobody is waiting for
 * go on uploading itself.
 */
export function useUploadQueue({ slug, onUploaded, lockVisibility }: Options) {
  const [rows, setRows] = useState<UploadRow[]>([])
  // The same rows, readable without waiting for a render. Every write goes
  // through `commit`, so the two never disagree.
  const queue = useRef<UploadRow[]>([])
  // Only `mutateAsync`, which the observer binds once: the mutation object
  // itself is a new value on every render and nothing here wants one.
  const { mutateAsync } = useUploadAsset(slug)
  const inFlight = useRef(0)
  /** The controller of every row on the wire, by row id. */
  const open = useRef(new Map<string, AbortController>())
  // The latest callback, so a row that finishes long after it was queued
  // calls the caller's current one rather than the one it started under.
  const onUploadedRef = useRef(onUploaded)
  useEffect(() => {
    onUploadedRef.current = onUploaded
  })

  function commit(next: UploadRow[]) {
    queue.current = next
    setRows(next)
  }

  function patch(id: string, change: Partial<UploadRow>) {
    commit(queue.current.map((row) => (row.id === id ? { ...row, ...change } : row)))
  }

  /** As many queued rows as there are free slots, oldest first. */
  function pump() {
    for (const row of [...queue.current]) {
      if (inFlight.current >= CONCURRENCY) break
      if (row.status === 'queued') send(row)
    }
  }

  function send(row: UploadRow) {
    const controller = new AbortController()
    open.current.set(row.id, controller)
    inFlight.current += 1
    patch(row.id, { status: 'uploading' })
    mutateAsync({
      file: row.file,
      alt: row.alt,
      visibility: row.visibility,
      folderId: row.folderId,
      signal: controller.signal,
      onProgress: (loaded, total) =>
        patch(row.id, { progress: total > 0 ? Math.round((loaded / total) * 100) : 0 }),
    }).then(
      ({ asset, existed }) => {
        release(row.id)
        patch(row.id, { status: existed ? 'duplicate' : 'done', progress: 100 })
        onUploadedRef.current?.(asset, existed)
        pump()
      },
      (error: unknown) => {
        release(row.id)
        // An abort is this queue's own doing — the row is already gone, or the
        // page is — and never something to report under a file.
        if (controller.signal.aborted) {
          pump()
          return
        }
        // The bytes are already in the project, with the other visibility, and
        // this upload named the one it wanted. Nothing went wrong, so the row
        // stops and asks rather than failing: `useExisting` below is the yes.
        //
        // Unless the caller pinned the visibility, in which case there is
        // nothing to ask: the file the project already holds is the one with
        // the other visibility, and that is exactly the file the pin rules
        // out. The row fails, in the sentence that says why, and carries no
        // `existing` — so the panel draws no offer to take it.
        if (isApiError(error) && error.visibilityMismatch !== null) {
          patch(
            row.id,
            lockVisibility === undefined
              ? {
                  status: 'mismatch',
                  message: error.message,
                  retryable: false,
                  existing: error.visibilityMismatch.asset,
                }
              : {
                  // Both halves: the API's sentence names the file and the
                  // visibility it already has, which is the fact somebody
                  // needs to go and change, and the rule after it says why
                  // that matters here. The rule alone would read as a refusal
                  // of the file they picked rather than of the one the
                  // project already holds.
                  status: 'failed',
                  message: `${error.message} ${copy.privateNotInMarkdown}`,
                  retryable: false,
                },
          )
          pump()
          return
        }
        patch(row.id, { status: 'failed', ...refusal(error) })
        pump()
      },
    )
  }

  /** The slot back, and the controller nobody can cancel through any more. */
  function release(id: string) {
    open.current.delete(id)
    inFlight.current -= 1
  }

  /**
   * Rows for files somebody has already decided about.
   *
   * No checks here any more: the upload dialog is the gate (spec §3.1), and it
   * is the only thing that calls this. A second copy of the refusals in the
   * sender would be a branch nothing could ever take.
   */
  function add(items: QueuedUpload[]) {
    const fresh: UploadRow[] = items.map(({ file, alt, visibility, folderId }) => ({
      id: `u${(nextRow += 1)}`,
      file,
      name: rowName(file),
      status: 'queued',
      progress: 0,
      message: null,
      retryable: false,
      // Fixed now, at enqueue: see `UploadRow.visibility`.
      visibility,
      folderId,
      alt,
    }))
    commit([...queue.current, ...fresh])
    pump()
  }

  function dismiss(id: string) {
    // Before the row goes: a request nobody is waiting for is bandwidth taken
    // from the rows still going up, and a quota spent on a file somebody has
    // just said they did not want.
    open.current.get(id)?.abort()
    commit(queue.current.filter((row) => row.id !== id))
  }

  /**
   * The same bytes again, for the one status where that can go differently.
   *
   * Guarded like `useExisting` below: a row waiting for a decision is not a
   * failure and must not be requeued, because sending the same bytes with the
   * same visibility would only earn the same refusal — and a finished row
   * would upload a file the project already has.
   */
  function retry(id: string) {
    const row = queue.current.find((row) => row.id === id)
    if (!row || row.status !== 'failed') return
    patch(id, { status: 'queued', progress: 0, message: null, retryable: false })
    pump()
  }

  /** The person chose the file the project already holds: the row is done, as a dedup is. */
  function useExisting(id: string) {
    // Belt to the braces above: with a pinned visibility no row ever reaches
    // `mismatch`, and this says out loud that the answer is not available
    // rather than leaving it to that being true.
    if (lockVisibility !== undefined) return
    const row = queue.current.find((row) => row.id === id)
    if (!row || row.status !== 'mismatch' || !row.existing) return
    patch(id, { status: 'duplicate', progress: 100, message: null })
    onUploadedRef.current?.(row.existing, true)
  }

  // Whatever is still going up when the page goes away goes with it.
  useEffect(() => {
    const requests = open.current
    return () => {
      for (const controller of requests.values()) controller.abort()
      requests.clear()
    }
  }, [])

  return { rows, add, dismiss, retry, useExisting, summary: uploadSummary(rows) }
}

/**
 * What the live region says (spec §9.2), including the rows that will never
 * reach the numerator.
 *
 * "3 of 5 uploaded" is the spec's sentence and stays the first half of it.
 * On its own it was a count of successes read as a count of progress: a
 * rate-limited row alone in the panel said "0 of 1 uploaded" with a Retry
 * beside it, and a drop of five with four refusals sat at "1 of 5 uploaded"
 * for ever — which, to somebody who only hears this line, is four files
 * still going up. The refusals are named rather than taken out of the
 * denominator: five files were dropped, and five is what happened.
 *
 * Taken out of the hook because the Markdown editor draws a panel over rows
 * this queue never saw — the files a client check refused before a byte went
 * up — and one panel counting its rows in two different sentences is how "2 of
 * 3" and "2 of 2" come to sit above the same three files.
 */
export function uploadSummary(rows: UploadRow[]): string {
  if (rows.length === 0) return ''
  const finished = rows.filter((row) => row.status === 'done' || row.status === 'duplicate').length
  const failed = rows.filter((row) => row.status === 'failed').length
  // Counted apart from the failures, because they are the opposite thing: a
  // failed row is over and a waiting one is not, and somebody who only hears
  // this line has to know there is something left for them to do.
  const waiting = rows.filter((row) => row.status === 'mismatch').length
  return `${finished} of ${rows.length} uploaded${failed === 0 ? '' : `, ${failed} failed`}${
    waiting === 0 ? '' : `, ${waiting} need${waiting === 1 ? 's' : ''} a decision`
  }`
}

/** The sentence for a failed row, and whether a Retry is worth offering. */
function refusal(error: unknown): { message: string; retryable: boolean } {
  if (!isApiError(error)) {
    // A dropped connection: the same file can go up once it is back.
    return { message: copy.somethingWentWrong, retryable: true }
  }
  if (error.status === 429) {
    return { message: tooManyMessage(error.retryAfterSeconds), retryable: true }
  }
  // The limiter fails closed on a Redis it cannot reach — 503, "Please try
  // again shortly." — and every other 5xx is the same shape of answer: the
  // bytes were never the problem, so the one useful offer is to send them
  // again.
  if (error.status >= 500) return { message: error.message, retryable: true }
  // A 422 about the file, or a 413 / 409 that has no field because there is
  // only one thing it can be about. Retrying the same bytes changes nothing.
  return { message: error.fields.file ?? error.fields._form ?? error.message, retryable: false }
}
