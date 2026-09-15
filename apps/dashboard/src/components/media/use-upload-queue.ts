import { useEffect, useRef, useState } from 'react'
import { isApiError } from '@/api/errors'
import { useAssetMaxBytes, useUploadAsset, type AssetView } from '@/api/hooks/assets'
import { copy } from '@/lib/copy'
import { formatBytes } from '@/lib/format-bytes'
import { WIDGET_FAMILY, WIDGET_NOUN, type FileWidget } from '@/lib/mime'

/** How many files go up at once (spec §9.2): enough to fill a connection, few enough never to trip the limiter. */
const CONCURRENCY = 2

export type UploadStatus = 'queued' | 'uploading' | 'done' | 'duplicate' | 'failed'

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
   * The privacy this row goes up with, fixed when `add()` created it.
   *
   * Captured here rather than read off `Options.visibility` at send time: the
   * toggle is per-batch data, not a callback, so a row already queued must not
   * change its answer because somebody flipped the control while it waited for
   * a slot. `retry()` replays this value for free.
   */
  visibility?: 'public' | 'private'
  /**
   * The folder this row goes up into, fixed when `add()` created it — the same
   * capture-at-enqueue rule `visibility` follows, and for the same reason:
   * navigating to another folder mid-batch must not redirect the files still
   * queued to wherever the page has since scrolled to.
   */
  folderId?: string | null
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

/**
 * What a row is called when its file is not.
 *
 * A file can reach a drop target with nothing usable for a name — empty, or
 * whitespace and control characters that §3.1 cleans away to nothing — and the
 * API is what names it on the way in (`upload.jpg`). That name does not exist
 * yet while the row is waiting, and a blank row label is a row a screen reader
 * cannot announce and a Dismiss button cannot be told apart by, so the panel
 * says this until the grid says the real one.
 */
export const UNNAMED = 'Unnamed file'

/**
 * What the panel calls a file: its own name as §3.1 will leave it.
 *
 * The cleaning half of the API's normalisation and no more — the panel is
 * showing a name, not minting one, so the extension a nameless upload ends up
 * with stays the API's business. What it buys is that a row never shows
 * characters the stored name will not have, and never shows nothing at all.
 */
export function rowName(file: File): string {
  return (
    file.name
      .replace(/\p{Cc}/gu, '')
      .replace(/\s+/g, ' ')
      .trim() || UNNAMED
  )
}

/** What a file over the cap is refused with, before any request (spec §9.2). */
export function overCapMessage(maxBytes: number): string {
  return `Files may be at most ${formatBytes(maxBytes)}.`
}

/** Whether a declared type answers one entry of an `accept` list: `image/*` or `image/png`. */
function matches(type: string, pattern: string): boolean {
  return pattern.endsWith('/*') ? type.startsWith(pattern.slice(0, -1)) : type === pattern
}

/**
 * What the field itself would refuse, in the API's own sentences (§8.3).
 *
 * The picker checks this before a byte goes up, so nobody uploads a file into
 * a project only to be told by the next save that the field cannot hold it —
 * and the wording is the server's, so the two answers never read as two
 * different problems.
 *
 * The file's declared type is a courtesy: a browser guesses it from the
 * extension, and the server's sniff is what actually decides. An unnamed type
 * is therefore let through rather than refused on a guess nobody made.
 */
function fieldRefusal(
  file: File,
  name: string,
  widget: FileWidget | undefined,
  accept: string[] | undefined,
  maxBytes: number | undefined,
): string | null {
  const declared = file.type
  const pinned = accept !== undefined && accept.length > 0
  if (declared !== '') {
    if (pinned && !accept.some((type) => matches(declared, type))) {
      return `"${name}" is not one of: ${accept.join(', ')}.`
    }
    if (!pinned && widget !== undefined) {
      // The family the widget pins, where it pins one: `image` and `video`
      // both do, and the API words those two refusals from one rule (§8.3),
      // so this words them from one too.
      const family = WIDGET_FAMILY[widget]
      if (family !== undefined && !declared.startsWith(family)) {
        return `"${name}" is not ${WIDGET_NOUN[widget]}.`
      }
    }
  }
  if (maxBytes !== undefined && file.size > maxBytes) {
    return `"${name}" is ${formatBytes(file.size)}; this field allows at most ${formatBytes(maxBytes)}.`
  }
  return null
}

let nextRow = 0

interface Options {
  slug: string
  /** Every file that landed — new or already here — as it lands. */
  onUploaded?: (asset: AssetView, existed: boolean) => void
  /** The field's own type list (§8.2), checked against the declared type before sending. */
  accept?: string[]
  /** The field's own size bound (§8.2), which is never the deployment's cap. */
  maxBytes?: number
  /** Which widget is asking, for the sentence when a type is refused with no `accept`. */
  widget?: FileWidget
  /** The privacy every file in this batch goes up with. Unset lets the API default. */
  visibility?: 'public' | 'private'
  /** The folder every file in this batch goes up into. Unset uploads to the root. */
  folderId?: string | null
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
 * The pre-flight refusals happen before a byte is sent, in the sentences the
 * API would have used: the deployment's cap, so the one number it set is
 * honoured on both ends, and — where the picker was opened by a field — that
 * field's own `accept` and `maxBytes` (§8.3), so nobody spends the project's
 * quota on a file the next save would refuse. Everything else is the server's verdict, placed under the file it
 * is about — `fields.file` for a 422, the envelope's `message` for a 413 or a
 * 409, because on an upload there is only one thing a refusal can be about.
 *
 * Every row on the wire owns an `AbortController`, so Dismiss and leaving the
 * page both stop the request rather than letting a file nobody is waiting for
 * go on uploading itself.
 */
export function useUploadQueue({
  slug,
  onUploaded,
  accept,
  maxBytes,
  widget,
  visibility,
  folderId,
}: Options) {
  const [rows, setRows] = useState<UploadRow[]>([])
  // The same rows, readable without waiting for a render. Every write goes
  // through `commit`, so the two never disagree.
  const queue = useRef<UploadRow[]>([])
  // Only `mutateAsync`, which the observer binds once: the mutation object
  // itself is a new value on every render and nothing here wants one.
  const { mutateAsync } = useUploadAsset(slug)
  const cap = useAssetMaxBytes(slug)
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
        if (!controller.signal.aborted) patch(row.id, { status: 'failed', ...refusal(error) })
        pump()
      },
    )
  }

  /** The slot back, and the controller nobody can cancel through any more. */
  function release(id: string) {
    open.current.delete(id)
    inFlight.current -= 1
  }

  function add(files: File[]) {
    const fresh: UploadRow[] = files.map((file) => {
      const name = rowName(file)
      // The deployment's cap first: it is the one refusal that is true of the
      // whole project, so a file over it is over it whichever field asked.
      const message =
        cap !== undefined && file.size > cap
          ? overCapMessage(cap)
          : fieldRefusal(file, name, widget, accept, maxBytes)
      return {
        id: `u${(nextRow += 1)}`,
        file,
        name,
        status: message === null ? 'queued' : 'failed',
        progress: 0,
        message,
        // Nothing about the same bytes changes on a second try.
        retryable: false,
        // Fixed now, at enqueue: see `UploadRow.visibility` and `UploadRow.folderId`.
        visibility,
        folderId,
      }
    })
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

  function retry(id: string) {
    patch(id, { status: 'queued', progress: 0, message: null, retryable: false })
    pump()
  }

  // Whatever is still going up when the page goes away goes with it.
  useEffect(() => {
    const requests = open.current
    return () => {
      for (const controller of requests.values()) controller.abort()
      requests.clear()
    }
  }, [])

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
   */
  const finished = rows.filter((row) => row.status === 'done' || row.status === 'duplicate').length
  const failed = rows.filter((row) => row.status === 'failed').length
  const summary =
    rows.length === 0
      ? ''
      : `${finished} of ${rows.length} uploaded${failed === 0 ? '' : `, ${failed} failed`}`

  return { rows, add, dismiss, retry, summary }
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
