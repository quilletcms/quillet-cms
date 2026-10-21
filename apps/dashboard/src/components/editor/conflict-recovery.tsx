import { useCallback, useEffect, useId, useMemo, useState } from 'react'
import { bodyErrorMessage, isApiError } from '@/api/errors'
import { readDocument, usePutDocument } from '@/api/hooks/documents'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Banner } from '@/components/states/banner'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { DocumentBody } from './document-body'
import { LineDiff } from './line-diff'
import { MetadataChoice } from './metadata-choice'
import { aboutTheBody, CONFLICT_CODE, serialise, UNPROCESSABLE } from './use-document-draft'
import type { MetadataField, MetadataFields, MetadataSide, MetadataSides } from './metadata-choice'
import type { DocumentMetadata } from './metadata-form'
import type { Problem } from '@/lib/json-schema-problems'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** Nothing refused. A constant, so clearing twice is not two renders. */
const NO_PROBLEMS: Problem[] = []

/** Every field taken from one side — how a reset answers all of them at once. */
function allFrom(side: MetadataSide): MetadataSides {
  return { title: side, order: side, tags: side, searchable: side, schema: side }
}

const MOVED_AGAIN =
  'This document moved on again while you were resolving. Refresh the comparison and check your result.'

const UNREADABLE = 'Could not read the latest saved version.'

/**
 * The metadata of a document as the form would hand it over.
 *
 * `searchable` is `null` where the folder is answering, because that is the
 * absence of a value rather than a `false`; `schema` follows *yours*, since
 * whether this kind of document can be bound at all is a fact about the
 * document and not about either side of the race.
 */
function metadataOf(view: DocumentView, bindable: boolean): MetadataFields {
  return {
    title: view.title,
    order: view.order,
    tags: view.tags,
    searchable: view.searchableSource === 'folder' ? null : view.searchable,
    schema: bindable ? view.schema : undefined,
  }
}

/** One field from each side, as the answers stand. */
function chosen(yours: MetadataFields, latest: MetadataFields, sides: MetadataSides) {
  const pick = <F extends MetadataField>(field: F): MetadataFields[F] =>
    sides[field] === 'latest' ? latest[field] : yours[field]
  return {
    title: pick('title'),
    order: pick('order'),
    tags: pick('tags'),
    searchable: pick('searchable'),
    schema: pick('schema'),
  }
}

interface ConflictRecoveryProps {
  slug: string
  env: string
  document: DocumentView
  /** The local edit the refused save was made of. */
  draft: string
  /** The text that edit started from — what both sides are compared against. */
  baseline: string
  /** The metadata the refused save carried, when there was one. */
  conflictMetadata: DocumentMetadata | null
  onResolved: (saved: DocumentView) => void
  onCancel: () => void
}

/**
 * What a refused save leads to: both versions, and somewhere to build the one
 * that keeps them.
 *
 * The four values the review asks for, in the order they matter — the version
 * this editor loaded, the latest saved version, the local edit, and the result.
 * The first three are read-only facts and the fourth is the only thing that
 * gets written, which is what keeps the workflow honest: there is no endpoint
 * here that overwrites anybody, only an ordinary conditional save made against
 * the version actually on screen. A second competing save is therefore refused
 * exactly like the first, and the result survives it.
 *
 * The latest version is fetched straight from the API rather than through the
 * route's query, so reading it cannot move the `doc` prop and reset the
 * metadata form over values somebody is in the middle of reconciling.
 */
export function ConflictRecovery({
  slug,
  env,
  document,
  draft,
  baseline,
  conflictMetadata,
  onResolved,
  onCancel,
}: ConflictRecoveryProps) {
  const headingId = useId()
  const [latest, setLatest] = useState<DocumentView | null>(null)
  const [reading, setReading] = useState(true)
  const [unreadable, setUnreadable] = useState<string | null>(null)
  // The result starts as yours: opening the comparison is a thing you do to
  // look, and looking never costs anybody their edit.
  const [result, setResult] = useState(draft)
  const [resultValid, setResultValid] = useState(true)
  const [resultContent, setResultContent] = useState<unknown>(undefined)
  const [sides, setSides] = useState<MetadataSides>(() => allFrom('yours'))
  const [problems, setProblems] = useState<Problem[]>(NO_PROBLEMS)
  const [refused, setRefused] = useState<string | null>(null)
  const [movedAgain, setMovedAgain] = useState(false)
  const [confirmReset, setConfirmReset] = useState<MetadataSide | null>(null)
  const put = usePutDocument(slug, env)

  // Bumped to ask again; the read itself is the effect below. Counted rather
  // than called, so the request belongs to the mounted component and is
  // abandoned with it — a panel closed mid-flight cannot land a version on a
  // screen that has gone.
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    readDocument(slug, env, document.key, document.locale).then(
      (read) => {
        if (!live) return
        setLatest(read)
        setReading(false)
      },
      (error: unknown) => {
        // The result is never touched by a read that failed: a revoked role and
        // a document somebody deleted are both reasons to say so and wait, not
        // reasons to throw away the only copy of the reconciliation.
        if (!live) return
        setUnreadable(bodyErrorMessage(error))
        setReading(false)
      },
    )
    return () => {
      live = false
    }
  }, [slug, env, document.key, document.locale, attempt])

  /** Read it again — after a failure, or after somebody saved again. */
  function refresh() {
    setReading(true)
    setUnreadable(null)
    setMovedAgain(false)
    setAttempt((n) => n + 1)
  }

  const theirs = useMemo(() => (latest === null ? null : serialise(latest)), [latest])
  // Whether this kind of document can name a schema at all — Markdown, plain
  // text and a folder's settings cannot — as the form that sent the refused
  // save had it. The document itself is the fallback for the case that cannot
  // happen: there is no panel without a conflict, and no conflict without a
  // save that carried metadata.
  const bindable = conflictMetadata !== null && conflictMetadata.schema !== undefined
  const mine: MetadataFields =
    conflictMetadata === null
      ? metadataOf(document, bindable)
      : {
          title: conflictMetadata.title,
          order: conflictMetadata.order,
          tags: conflictMetadata.tags,
          searchable: conflictMetadata.searchable,
          schema: conflictMetadata.schema,
        }
  const theirMetadata = latest === null ? null : metadataOf(latest, bindable)

  /** Whichever side, with everything the last attempt complained about gone. */
  function reset(side: MetadataSide) {
    if (side === 'latest' && theirs === null) return
    setResult(side === 'latest' ? (theirs as string) : draft)
    setSides(allFrom(side))
    setProblems(NO_PROBLEMS)
    setRefused(null)
  }

  /**
   * Resetting, asked about first where it would cost something.
   *
   * Only where the result is neither side any more: a result still equal to one
   * of the two is a choice that can be made again in one click, and a dialog
   * over it would be a reflex rather than a decision (spec §9.2).
   */
  function askReset(side: MetadataSide) {
    if (result !== draft && result !== theirs) {
      setConfirmReset(side)
      return
    }
    reset(side)
  }

  const onResultValidity = useCallback((valid: boolean, parsed?: unknown) => {
    setResultValid(valid)
    if (valid) setResultContent(parsed)
  }, [])

  async function saveResolved() {
    if (latest === null) return
    setRefused(null)
    setMovedAgain(false)
    setProblems(NO_PROBLEMS)
    const metadata = chosen(mine, theirMetadata ?? mine, sides)
    try {
      const saved = await put.mutateAsync({
        key: document.key,
        locale: document.locale,
        // The version on screen, which is the whole contract: if somebody saved
        // again while this was being written, this save is refused too.
        ifMatch: latest.contentHash,
        body: {
          type: document.type,
          content: document.type === 'json' ? resultContent : result,
          title: metadata.title,
          order: metadata.order,
          tags: metadata.tags,
          searchable: metadata.searchable,
          ...(metadata.schema === undefined ? {} : { schema: metadata.schema }),
          message: `Resolved a conflict with v${latest.version}`,
        },
      })
      onResolved(saved)
    } catch (error) {
      if (isApiError(error) && error.code === CONFLICT_CODE) {
        setMovedAgain(true)
        return
      }
      // The same split the ordinary save makes: a path into the body is marked
      // in the editor holding it, and the sentence is said out loud as well —
      // there is no form here to put a field message under, and a marker in
      // CodeMirror's gutter is not an announcement.
      if (isApiError(error) && error.status === UNPROCESSABLE && document.type === 'json') {
        const body = Object.entries(error.fields).filter(([field]) => aboutTheBody(field))
        if (body.length > 0) setProblems(body.map(([path, message]) => ({ path, message })))
      }
      setRefused(bodyErrorMessage(error))
    }
  }

  // `resultContent` is what the editor parsed, and a save never parses the text
  // a second time — so until it has reported one there is nothing to send. It
  // can only be `undefined` before the editor's chunk has loaded and reported;
  // `JSON.parse` never answers `undefined` for a text that parses.
  const parsed = document.type !== 'json' || resultContent !== undefined
  // The save goes out conditioned on the version on screen or it does not go
  // out at all, so every way of *not* knowing that version closes it: no read
  // yet, a read in flight, a read that failed (the version shown is now only
  // the last one that arrived), a document with no hash to quote, and a save
  // the API has just refused for a conflict — after which the alert's
  // "Refresh comparison" is the only way on, rather than a second attempt that
  // is certain to be refused for the same reason.
  const known = latest !== null && latest.contentHash !== null && unreadable === null && !reading
  const canSave = known && !movedAgain && resultValid && parsed && !put.isPending

  return (
    <section
      aria-labelledby={headingId}
      className="flex min-h-0 flex-col gap-4 overflow-auto rounded-lg border p-4"
    >
      <div className="flex flex-col gap-1">
        <h2 id={headingId} className="font-heading text-sm font-medium">
          Resolve the conflict
        </h2>
        <p className="text-xs text-muted-foreground">
          {latest === null
            ? 'Both sides are shown against the version you loaded.'
            : `Latest saved is v${latest.version}. Both sides are shown against the version you loaded; the result is saved against the latest.`}
        </p>
      </div>

      {reading ? <LoadingState label="Reading the latest saved version" rows={3} /> : null}

      {unreadable === null ? null : (
        <Banner
          tone="error"
          title={UNREADABLE}
          action={
            <Button variant="outline" size="sm" onClick={refresh}>
              Retry
            </Button>
          }
        >
          {unreadable}
        </Banner>
      )}

      {movedAgain ? (
        <Banner
          tone="error"
          action={
            <Button variant="outline" size="sm" onClick={refresh}>
              Refresh comparison
            </Button>
          }
        >
          {MOVED_AGAIN}
        </Banner>
      ) : null}

      {refused === null ? null : (
        <Banner tone="error" title="Could not save the resolved version">
          {refused}
        </Banner>
      )}

      {theirs === null ? null : (
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-1.5">
            <h3 className="text-xs font-medium">Latest saved</h3>
            <LineDiff before={baseline} after={theirs} label="Their changes" />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <h3 className="text-xs font-medium">Your edits</h3>
            <LineDiff before={baseline} after={draft} label="Your changes" />
          </div>
        </div>
      )}

      {theirMetadata === null ? null : (
        <MetadataChoice
          yours={mine}
          latest={theirMetadata}
          choice={sides}
          onChange={(field, side) => setSides((current) => ({ ...current, [field]: side }))}
        />
      )}

      <div className="flex min-h-0 flex-col gap-1.5">
        <h3 className="text-xs font-medium">Result</h3>
        <DocumentBody
          type={document.type}
          value={result}
          onChange={setResult}
          onValidity={onResultValidity}
          label="Result"
          diagnostics={problems}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Outline: Publish on the page bar is the editor's one primary
            action (spec §4), and this panel is part of the same screen. */}
        <Button variant="outline" size="sm" onClick={() => void saveResolved()} disabled={!canSave}>
          Save resolved version
        </Button>
        <Button variant="outline" size="sm" onClick={() => askReset('yours')}>
          Reset to yours
        </Button>
        <Button
          variant="outline"
          size="sm"
          onClick={() => askReset('latest')}
          disabled={theirs === null}
        >
          Reset to latest
        </Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </div>

      <ConfirmDialog
        open={confirmReset !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmReset(null)
        }}
        title="Discard your result?"
        target={document.key}
        description={
          confirmReset === 'latest'
            ? 'The result you built is replaced by the latest saved version. Your own edits are still here under "Reset to yours".'
            : 'The result you built is replaced by your own edits. The latest saved version is still here under "Reset to latest".'
        }
        confirmLabel="Discard and reset"
        destructive
        onConfirm={() => {
          if (confirmReset !== null) reset(confirmReset)
        }}
      />
    </section>
  )
}
