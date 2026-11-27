import { copy } from '@/lib/copy'
import { lakeNameOf } from '@/lib/key'
import type { components } from './schema'

/** One file as the API describes it, the shape a refusal can carry whole. */
export type AssetView = components['schemas']['AssetView']

export type AssetVisibility = AssetView['visibility']

/**
 * The substance of a `visibility_mismatch` (409, on an upload): the file the
 * project already holds with the same bytes, and the visibility the upload
 * asked for and did not get. Both, because the offer somebody is shown —
 * "use the existing public file" — needs the file, and the sentence needs to
 * say which of the two was refused.
 */
export type VisibilityMismatch = { asset: AssetView; requestedVisibility: AssetVisibility }

/**
 * One thing standing in the way of a refusal.
 *
 * Two envelopes carry this: a document that other documents reference
 * (`{ key, locale }`), and a locale that still has documents (`{ env, key }`).
 * The key is what every reader puts in a sentence, so it is the one field
 * that is always there.
 */
export type UsedBy = { key: string; locale?: string; env?: string }

/**
 * One document a promotion would have written whose target head has moved
 * (`base_mismatch`, 409, §5.4).
 *
 * `remoteVersion` and `remoteHash` are the head the target holds *now*, which
 * is what lets the screen mark the row with the version it moved to rather
 * than merely saying that something changed. Both are nullable: a key that was
 * deleted in the target since the compare has no head at all, and that is a
 * conflict exactly as a newer version is.
 */
export type BaseConflict = {
  key: string
  locale: string
  remoteVersion: number | null
  remoteHash: string | null
}

/**
 * What a folder still holds, on the one refusal that counts rather than names
 * (`in_use`, 409, on `DELETE .../folders/:id`). Every other `in_use` names its
 * referrers through `usedBy`; a folder's refusal has nothing to name — a file
 * and a subfolder are not documents somebody can go and edit — so the API
 * counts them instead, and this is that count as the dashboard is willing to
 * render it.
 */
export type Contains = { files: number; folders: number }

/**
 * Every failure the API reports, as one exception.
 *
 * The API answers `{ error, message }` on every non-2xx, where `error` is a
 * machine code (`unauthorized`, `not_found`, `validation_failed`, …) and
 * `message` is a sentence written for a person. 422 and the batch 403 add
 * `fields`: one message per offending input, keyed by a dotted path a form can
 * place it under. `ApiError` carries all three so a call site never has to know
 * which envelope a route happened to serve.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string>,
    /**
     * The documents that made this refusal necessary (`in_use`, 409), capped
     * at fifty by the API: the referrers of a document it would not delete or
     * rename, or the documents still written in a locale a project is trying
     * to drop. Empty on every other failure, so a call site can name them
     * without first asking which envelope arrived.
     */
    readonly usedBy: UsedBy[] = [],
    /**
     * `Retry-After` in seconds, where the answer carried one.
     *
     * Only a 429 and a 503 send it, and only as delta-seconds: the API writes
     * `ceil(windowMs / 1000)` off the window it is actually configured with,
     * which is the one thing that makes "try again in …" true at a deployment
     * that did not keep the default. `undefined` for a header that is absent
     * or is an HTTP-date, because a caller that cannot say a number should say
     * the general thing rather than a wrong number.
     */
    readonly retryAfterSeconds?: number,
    /**
     * The `contains` a folder's non-empty delete answers with (§8), or `null`
     * for every other failure and for a body that never carried one — `0` is
     * a real count and `null` is "this envelope has nothing to say here",
     * which is why the field is nullable rather than defaulting to zeroes.
     */
    readonly contains: Contains | null = null,
    /**
     * The file already in the project, and the visibility that was asked for,
     * on the one 409 an upload answers that is not a failure
     * (`visibility_mismatch`) — `null` on every other envelope. Carried whole
     * so that choosing the existing file needs no second request.
     */
    readonly visibilityMismatch: VisibilityMismatch | null = null,
    /**
     * The documents whose target head moved under a promotion's `baseHash`
     * (`base_mismatch`, 409) — empty on every other failure.
     *
     * Carried rather than summarised because the screen that raised it has a
     * row per entry: §9.6 marks each conflicting row with the version the
     * target holds now and *keeps the rest of the selection*, which needs the
     * list and not a sentence about it.
     */
    readonly conflicts: BaseConflict[] = [],
  ) {
    super(message)
    this.name = 'ApiError'
  }

  /** Whether this failure has something to say about particular inputs. */
  get hasFieldErrors(): boolean {
    return Object.keys(this.fields).length > 0
  }
}

/** Narrows a caught value — a query's `error` above all — to our own failure. */
export function isApiError(e: unknown): e is ApiError {
  return e instanceof ApiError
}

/**
 * `fields` as we are willing to render it: a plain object of strings.
 *
 * Anything else — an array, a nested object, a number — is dropped rather than
 * cast, because the only thing the dashboard does with a field message is put
 * it under an input, and `[object Object]` under an input is worse than
 * nothing. A body that disagrees with the contract is a server bug; it must
 * still not become a crash in a form.
 */
function readFields(value: unknown): Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {}
  const fields: Record<string, string> = {}
  for (const [key, message] of Object.entries(value)) {
    if (typeof message === 'string') fields[key] = message
  }
  return fields
}

/**
 * `usedBy` as we are willing to render it: a key, and whichever of the two
 * optional fields came with it.
 *
 * The same rule as `readFields` above, for the same reason: the only thing the
 * dashboard does with an entry is put its key in a sentence, and a body that
 * disagrees with the contract must produce a shorter list rather than
 * `[object Object]` in the middle of a refusal. The key is the one field every
 * reader needs, so an entry without one is dropped and an entry whose `locale`
 * or `env` is not a string keeps the key and loses that field.
 */
function readUsedBy(value: unknown): UsedBy[] {
  if (!Array.isArray(value)) return []
  const usedBy: UsedBy[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const { key, locale, env } = entry as { key?: unknown; locale?: unknown; env?: unknown }
    if (typeof key !== 'string') continue
    usedBy.push({
      key,
      ...(typeof locale === 'string' ? { locale } : {}),
      ...(typeof env === 'string' ? { env } : {}),
    })
  }
  return usedBy
}

/**
 * `conflicts` as we are willing to render it: a key and a locale, and the two
 * head fields where they are numbers and strings.
 *
 * `readUsedBy`'s rule, for `readUsedBy`'s reason: the screen puts the key on a
 * row and the version in a mark beside it, so an entry that names no document
 * is dropped and an entry whose head fields are the wrong type keeps the row
 * and loses the mark rather than drawing `vNaN`.
 */
function readConflicts(value: unknown): BaseConflict[] {
  if (!Array.isArray(value)) return []
  const conflicts: BaseConflict[] = []
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue
    const { key, locale, remoteVersion, remoteHash } = entry as {
      key?: unknown
      locale?: unknown
      remoteVersion?: unknown
      remoteHash?: unknown
    }
    if (typeof key !== 'string' || typeof locale !== 'string') continue
    conflicts.push({
      key,
      locale,
      remoteVersion: typeof remoteVersion === 'number' ? remoteVersion : null,
      remoteHash: typeof remoteHash === 'string' ? remoteHash : null,
    })
  }
  return conflicts
}

/**
 * `contains` as we are willing to render it: both counts, or neither.
 *
 * The same rule as `readFields` and `readUsedBy`: a body that disagrees with
 * the contract must produce nothing useful rather than a `NaN` in a sentence.
 * A partial object — one count present, the other missing or the wrong type —
 * is dropped whole, because "It holds 1 file and NaN folders." is worse than
 * falling back to the envelope's own message.
 */
function readContains(value: unknown): Contains | null {
  if (typeof value !== 'object' || value === null) return null
  const { files, folders } = value as { files?: unknown; folders?: unknown }
  if (typeof files !== 'number' || typeof folders !== 'number') return null
  return { files, folders }
}

/**
 * The `visibility_mismatch` envelope as we are willing to render it: the file
 * and the visibility that was asked for, or neither.
 *
 * The same rule as `readContains` — a partial body is dropped whole rather
 * than half-read — with one addition: the asset is only trusted as far as an
 * object with a string `id`, which is what every offer built on it needs. The
 * code is checked too, because `asset` is a plausible key on a future envelope
 * that means something else entirely.
 */
function readVisibilityMismatch(
  code: string,
  envelope: {
    requestedVisibility?: unknown
    asset?: unknown
  },
): VisibilityMismatch | null {
  if (code !== 'visibility_mismatch') return null
  const { requestedVisibility, asset } = envelope
  if (requestedVisibility !== 'public' && requestedVisibility !== 'private') return null
  if (typeof asset !== 'object' || asset === null) return null
  if (typeof (asset as { id?: unknown }).id !== 'string') return null
  return { asset: asset as AssetView, requestedVisibility }
}

/**
 * Turns a failed `Response` into an `ApiError`. Never throws, and never
 * rejects: it is called from the one place that turns a response into an
 * exception, so a second failure there would replace a 502 the caller can
 * explain with a `SyntaxError` nobody can.
 *
 * A body that is missing, empty or not JSON — a proxy's HTML error page, a
 * gateway timeout — still yields the status, and a code of `http_<status>` so
 * that branching on `code` works even when nothing structured arrived.
 */
export async function toApiError(res: Response): Promise<ApiError> {
  let body: unknown
  try {
    body = await res.json()
  } catch {
    // Missing, empty, or not JSON — an HTML error page from a proxy, say. There
    // is nothing to read, and the status below still says everything we know.
  }
  const envelope = (body ?? {}) as {
    error?: unknown
    message?: unknown
    fields?: unknown
    usedBy?: unknown
    contains?: unknown
    conflicts?: unknown
    requestedVisibility?: unknown
    asset?: unknown
  }
  const code = typeof envelope.error === 'string' ? envelope.error : `http_${res.status}`
  const message =
    typeof envelope.message === 'string' ? envelope.message : `The server answered ${res.status}.`
  return new ApiError(
    res.status,
    code,
    message,
    readFields(envelope.fields),
    readUsedBy(envelope.usedBy),
    readRetryAfter(res.headers.get('retry-after')),
    readContains(envelope.contains),
    readVisibilityMismatch(code, envelope),
    readConflicts(envelope.conflicts),
  )
}

/** `Retry-After` as whole seconds, or `undefined` for anything else. */
function readRetryAfter(raw: string | null): number | undefined {
  if (raw === null || !/^\s*\d+\s*$/.test(raw)) return undefined
  const seconds = Number(raw.trim())
  return Number.isFinite(seconds) && seconds > 0 ? seconds : undefined
}

/**
 * What to tell somebody about a failure that has no form to land in.
 *
 * A confirmation dialog has no inputs, so a 422's field messages have nowhere
 * to go — and they are the sentence that matters: removing the last owner is
 * refused with `fields.userId`, while the envelope's own `message` is the
 * generic "Could not change the project members." Same rule as `useApiForm`'s
 * orphans, for the callers that are not forms.
 */
export function errorMessage(err: unknown): string {
  if (!isApiError(err)) return copy.somethingWentWrong
  return err.hasFieldErrors ? Object.values(err.fields).join(' ') : err.message
}

/**
 * A field message led by the place it is about, for a screen with no input to
 * put it under: "title: Must be a string." The `content.` the API keys every
 * body path with is dropped, because on such a screen the body is the only
 * thing a path could be into — and "Missing `title`." on its own is fine, but
 * "Must be a string." is not a sentence anybody can act on without the path.
 */
export function pathLedMessage(path: string, message: string): string {
  return `${path.replace(/^content\./, '')}: ${message}`
}

/**
 * `errorMessage` for a refusal of a body: every field message led by its
 * path, or the envelope's own sentence when it named no field.
 */
export function bodyErrorMessage(err: unknown): string {
  if (!isApiError(err)) return copy.somethingWentWrong
  if (!err.hasFieldErrors) return err.message
  return Object.entries(err.fields)
    .map(([path, message]) => pathLedMessage(path, message))
    .join(' ')
}

/** How many referrers a refusal names before it starts counting them. */
const NAMED_REFERRERS = 5

/**
 * A refusal that carries referrers, as one sentence.
 *
 * The API's own message says what happened — "remove those references first" —
 * and says nothing about *where*, which is the only part somebody can act on.
 * So the keys follow it, by document rather than by place: the same page
 * pointing at this document from three slots is one document to go and edit.
 * How many are named, and why, is `nameKeys`'s rule.
 */
export function inUseMessage(error: unknown): string {
  if (!isApiError(error)) return copy.somethingWentWrong
  if (error.usedBy.length === 0) return error.message
  return inUseRefusal([...new Set(error.usedBy.map((use) => use.key))], error.message)
}

/**
 * The referrers of a refused delete or rename, as the sentence a person reads:
 * `documentsSentence` and the documents named, then the data lakes named by
 * name (design §8.3).
 *
 * Apart, because the two are fixed in different places — a document is
 * opened and its reference edited, a lake's field is removed on the lake's
 * page — and because "referenced by other documents; _lakes/checkout-errors"
 * names a lake by a key nobody types. A key under `_lakes/` that names no lake
 * (`_lakes/_index`, which cannot hold a reference anyway) is a document like
 * any other. With no lake among `keys` this is the sentence it always was.
 */
export function inUseRefusal(keys: readonly string[], documentsSentence: string): string {
  const documents: string[] = []
  const lakes: string[] = []
  for (const key of keys) {
    const lake = lakeNameOf(key)
    if (lake === null) documents.push(key)
    else lakes.push(lake)
  }
  const parts: string[] = []
  if (documents.length > 0 || lakes.length === 0) {
    parts.push(
      documents.length > 0 ? `${documentsSentence} ${nameKeys(documents)}.` : documentsSentence,
    )
  }
  if (lakes.length > 0) parts.push(copy.lakes.inLakesRefusal(lakes))
  return parts.join(' ')
}

/**
 * The same refusal for a file, whose referrers live in more than one
 * environment: each is named as `env · key`, once per document, five then a
 * count — `nameKeys`'s rule with the environment in front, because
 * "landing/spring" alone no longer says which page to open.
 */
export function assetInUseMessage(error: unknown): string {
  if (!isApiError(error)) return copy.somethingWentWrong
  if (error.usedBy.length === 0) return error.message
  const places = [
    ...new Set(error.usedBy.map((use) => (use.env ? `${use.env} · ${use.key}` : use.key))),
  ]
  return `${error.message} ${nameKeys(places)}.`
}

/**
 * Why a component cannot be deleted, with the things using it named.
 *
 * The API's own sentence first — `This component is in use.` — because that is
 * the rule; then the referrers, because "in use" with nothing named is a
 * refusal somebody cannot act on. Five, then a count: the dialog is a
 * paragraph, and a list of fifty keys in one is a list nobody reads.
 *
 * Each referrer carries its locale, unlike `inUseMessage`'s: a component binds
 * a key, so `landing/spring` appears once per translation that is bound to it,
 * and collapsing them would name a document without saying which row to open.
 */
export function componentInUseMessage(error: unknown): string {
  if (!isApiError(error)) return 'Could not delete this component.'
  if (error.usedBy.length === 0) return error.message
  const places = error.usedBy.map((use) => (use.locale ? `${use.key} (${use.locale})` : use.key))
  return `${error.message} ${nameKeys(places)}.`
}

/**
 * Why a folder cannot be deleted, with what is still inside it counted.
 *
 * The API's own sentence — "This folder is not empty." — says nothing about
 * what to do next, and the referrer-naming this module's other `*InUseMessage`
 * helpers do does not apply: a file and a subfolder are not documents with a
 * key to name, only a count of them. So the counts are built into the
 * sentence instead, since "empty it first" is only actionable once you know
 * what is in there. Either count can be zero — Task 7's double refuses on a
 * file alone or a subfolder alone — so a zero count is left out rather than
 * printed as "0 folders".
 */
export function folderInUseMessage(error: unknown): string {
  if (!isApiError(error)) return copy.somethingWentWrong
  if (error.contains === null) return error.message
  const { files, folders } = error.contains
  const parts = [
    files > 0 ? `${files} file${files === 1 ? '' : 's'}` : null,
    folders > 0 ? `${folders} folder${folders === 1 ? '' : 's'}` : null,
  ].filter((part): part is string => part !== null)
  if (parts.length === 0) return error.message
  return `${error.message} It holds ${parts.join(' and ')}. Empty it first.`
}

/**
 * Some of a list of keys, and a count of the rest.
 *
 * Five, then a count. A dialog that listed fifty keys would be a dialog nobody
 * reads to the end, and the Used-by panel on the document itself is where the
 * whole list belongs. Shared between `inUseMessage` and the gate on the row
 * actions, so a refusal reads the same however it was arrived at.
 */
export function nameKeys(keys: readonly string[]): string {
  const named = keys.slice(0, NAMED_REFERRERS)
  const rest = keys.length - named.length
  return `${named.join(', ')}${rest > 0 ? ` and ${rest} more` : ''}`
}
