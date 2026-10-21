import { useId, useMemo, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { History } from 'lucide-react'
import { bodyErrorMessage } from '@/api/errors'
import { usePerson } from '@/api/hooks/auth'
import { usePutDocument } from '@/api/hooks/documents'
import { useVersions } from '@/api/hooks/publishing'
import { IconNameTip } from '@/components/shell/icon-name-tip'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { NativeSelect } from '@/components/ui/native-select'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { author } from '@/lib/author'
import { isObject } from '@/lib/json-schema-problems'
import { relativeTime } from '@/lib/relative-time'
import { diffSchemas } from '@/lib/schema-diff'
import { SchemaDiffView } from './schema-diff-view'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']
type VersionView = components['schemas']['VersionView']

/** What a refusal to restore is led by, in the row of the version it was about. */
const RESTORE_FAILED = 'Could not restore this version'

/** Why Restore is not on offer while the builder is holding an edit. */
const UNSAVED = 'This component has unsaved changes. Save or discard them first.'

/** What the oldest version's disclosure has to say. */
const FIRST = 'First version.'

interface ComponentVersionsProps {
  slug: string
  env: string
  /** The document the component *is* (§2.1) — and what a restore writes back. */
  doc: DocumentView
  /** What the component is called on screen (§8.3). */
  name: string
  /** Whether the builder is holding work that a restore would write over. */
  dirty: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Awaited after a restore lands, so the builder can open on the restored body. */
  onRestored: () => void | Promise<void>
}

/**
 * A component's history, with what changed between one version and the next
 * (§6.7).
 *
 * `bodies: true`, which is the one difference from the document editor's
 * history sheet: a diff needs the bodies, and the editor's default omits them
 * because most histories are read for their dates. A component's history is
 * short — it is a file somebody edits by hand — so the extra weight is a few
 * kilobytes, and the alternative is a request per disclosure.
 *
 * The request waits for the sheet to open, as the editor's does. Restore is
 * the existing gesture, unchanged: a `PUT` of the old body with
 * `message: "Restored v<n>"`, which appends a version rather than rewinding to
 * one — history is append-only and a restore is an edit like any other.
 */
export function ComponentVersions({
  slug,
  env,
  doc,
  name,
  dirty,
  open,
  onOpenChange,
  onRestored,
}: ComponentVersionsProps) {
  const navigate = useNavigate()
  const me = usePerson()
  const versions = useVersions(slug, env, doc.key, doc.locale, { enabled: open, bodies: true })
  const put = usePutDocument(slug, env)
  // Which version the last refusal was about, so it is shown in that row and
  // nowhere else — and cleared by the next attempt rather than left hanging
  // over a version somebody has since moved on from.
  const [refusal, setRefusal] = useState<{ version: number; message: string } | null>(null)
  const [restoring, setRestoring] = useState<number | null>(null)
  const unsavedId = useId()

  const items = versions.items

  /**
   * Restoring writes the old bytes as a new version — the API has no way to
   * move a document back to one, and would be wrong to have one: the history
   * is what happened, and rewinding it would delete the record that a change
   * was ever made.
   *
   * The title comes from the *body*, not from the document, which is where
   * this parts company with the editor's restore: a component's title is its
   * root `title` (§2.1), so a restore that kept the document's would leave the
   * library calling this thing something its own body does not.
   */
  function restore(version: VersionView) {
    setRefusal(null)
    setRestoring(version.number)
    const title = isObject(version.content) ? version.content.title : undefined
    put.mutate(
      {
        key: doc.key,
        locale: doc.locale,
        body: {
          type: doc.type,
          content: version.content,
          title: typeof title === 'string' && title !== '' ? title : null,
          order: doc.order,
          tags: doc.tags,
          searchable: doc.searchableSource === 'document' ? doc.searchable : null,
          message: `Restored v${version.number}`,
        },
      },
      {
        onError: (error) => {
          setRestoring(null)
          setRefusal({ version: version.number, message: bodyErrorMessage(error) })
        },
        onSuccess: async () => {
          setRestoring(null)
          // Closed first, as View closes it: the sheet is a view of the
          // component, and leaving it hanging over the body it has just put
          // back would hide the thing the person asked for.
          onOpenChange(false)
          await onRestored()
        },
      },
    )
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {/* Quiet, as the editor's History is (spec §5.3): Save and Publish are
          what the builder's bar is for. The icon alone below 1280 px, keeping
          its name, which the tooltip then shows. */}
      <IconNameTip name="Versions">
        <SheetTrigger asChild>
          <Button variant="ghost" size="sm">
            <History aria-hidden="true" />
            <span className="max-xl:sr-only">Versions</span>
          </Button>
        </SheetTrigger>
      </IconNameTip>
      <SheetContent side="right" className="gap-0 overflow-y-auto data-[side=right]:sm:max-w-3xl">
        <SheetHeader>
          <SheetTitle>Versions of {name}</SheetTitle>
          <SheetDescription>
            {doc.key} ({doc.locale})
          </SheetDescription>
        </SheetHeader>

        {versions.isPending ? (
          <LoadingState label="Loading the versions" rows={3} className="p-4" />
        ) : versions.isError ? (
          <ErrorState
            error={versions.error}
            onRetry={() => void versions.refetch()}
            className="m-4"
          />
        ) : items.length === 0 ? (
          <EmptyState
            title="No versions yet"
            description="This component has not been saved yet."
            className="m-4 border-0 py-6"
          />
        ) : (
          <>
            {items.length > 1 ? <Compare items={items} /> : null}
            {dirty ? (
              <p id={unsavedId} className="border-b px-4 py-2 text-xs text-on-muted">
                {UNSAVED}
              </p>
            ) : null}
            <ul aria-label="Versions" className="flex flex-col">
              {items.map((version, at) => (
                <VersionRow
                  key={version.number}
                  version={version}
                  // Newest first, so the one before it is the next row down.
                  previous={items[at + 1]}
                  me={me?.id}
                  head={doc.version}
                  blocked={dirty ? unsavedId : null}
                  restoring={restoring === version.number}
                  refusal={refusal?.version === version.number ? refusal.message : null}
                  onView={() => {
                    onOpenChange(false)
                    void navigate({
                      to: '.',
                      search: (previous) => ({ ...previous, version: version.number }),
                    })
                  }}
                  onRestore={() => restore(version)}
                />
              ))}
            </ul>
          </>
        )}
      </SheetContent>
    </Sheet>
  )
}

/**
 * Any two versions, and what is between them (§6.7).
 *
 * It opens on the head and the one before it, because "what changed in the
 * last save" is the question somebody opening a history came with — and the
 * two selects are there for the other one, which is "what has changed since
 * the version we shipped".
 */
function Compare({ items }: { items: VersionView[] }) {
  const [chosenFrom, setFrom] = useState<number | null>(null)
  const [chosenTo, setTo] = useState<number | null>(null)
  const from = chosenFrom ?? items[1].number
  const to = chosenTo ?? items[0].number
  const older = items.find((version) => version.number === from)
  const newer = items.find((version) => version.number === to)
  const result = useMemo(
    () => (older && newer ? diffSchemas(older.content, newer.content) : null),
    [older, newer],
  )
  const label = `From v${from} to v${to}`

  return (
    <section aria-label="Compare" className="flex flex-col gap-2 border-b p-4">
      <div className="flex flex-wrap items-end gap-3">
        <Picker label="From" value={from} items={items} onChange={setFrom} />
        <Picker label="To" value={to} items={items} onChange={setTo} />
      </div>
      <p className="text-sm font-medium tabular-nums">{label}</p>
      {result === null || older === undefined || newer === undefined ? null : (
        <SchemaDiffView
          result={result}
          older={older.content}
          newer={newer.content}
          from={`v${from}`}
          to={`v${to}`}
          label={label}
        />
      )}
    </section>
  )
}

/**
 * One end of the comparison.
 *
 * The platform's own `<select>` (`ui/native-select.tsx`): a short closed list
 * of numbers is exactly what it is for, and it keeps a listbox out of a
 * dialog — where the richer control hides the panel behind it from assistive
 * technology while it is open.
 */
function Picker({
  label,
  value,
  items,
  onChange,
}: {
  label: string
  value: number
  items: VersionView[]
  onChange: (version: number) => void
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </label>
      <NativeSelect
        id={id}
        value={`v${value}`}
        onChange={(event) => onChange(Number(event.target.value.slice(1)))}
      >
        {items.map((version) => (
          <option key={version.number} value={`v${version.number}`}>
            v{version.number}
          </option>
        ))}
      </NativeSelect>
    </div>
  )
}

interface RowProps {
  version: VersionView
  /** The version before this one, or nothing when this is the first. */
  previous: VersionView | undefined
  me: string | undefined
  /** The version the draft is at: restoring that one is restoring what is open. */
  head: number | null
  /** The id of the sentence saying why Restore is off, or `null` while it is on. */
  blocked: string | null
  restoring: boolean
  refusal: string | null
  onView: () => void
  onRestore: () => void
}

/**
 * One version: what it is, who made it, and — on request — what it changed.
 *
 * The diff is derived when the disclosure opens rather than with the list: a
 * history of twenty versions is twenty parses and twenty walks, for an answer
 * nineteen of them were never asked for.
 */
function VersionRow({
  version,
  previous,
  me,
  head,
  blocked,
  restoring,
  refusal,
  onView,
  onRestore,
}: RowProps) {
  const [open, setOpen] = useState(false)
  const live = version.publishedAt !== null && version.unpublishedAt === null
  const label = `What changed in v${version.number}`
  const unavailable = blocked !== null || restoring

  return (
    <li
      aria-label={`v${version.number}`}
      className="flex flex-col gap-1 border-b px-4 py-3 last:border-b-0"
    >
      <div className="flex items-center gap-2">
        <span className="text-sm font-medium tabular-nums">v{version.number}</span>
        {live ? <Badge variant="secondary">Published</Badge> : null}
        <time
          dateTime={version.createdAt}
          title={version.createdAt}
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
        </p>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-expanded={open}
          onClick={() => setOpen((was) => !was)}
        >
          {label}
        </Button>
        <Button type="button" variant="outline" size="xs" onClick={onView}>
          View
        </Button>
        {version.number === head ? null : (
          <Button
            type="button"
            size="xs"
            // Secondary rather than the dimmed primary the rest of the
            // dashboard uses for this. The 4.08:1 this comment used to claim
            // for `aria-disabled:opacity-70` over `--primary` was wrong —
            // measured from the painted pixels it is **6.79:1**, because CSS
            // applies `opacity` to the element as a group rather than to its
            // text and its own background separately. The grey is kept anyway:
            // at 18:1 it says "not now" without asking anybody to read a dimmed
            // label, and the sentence above the list says why.
            variant={unavailable ? 'secondary' : 'default'}
            // `aria-disabled` and not `disabled`: a control that cannot be
            // reached cannot explain itself, and the reason is the whole point
            // (§9.4). The sentence it points at is above the list.
            aria-disabled={unavailable || undefined}
            aria-describedby={blocked ?? undefined}
            onClick={() => {
              if (unavailable) return
              onRestore()
            }}
          >
            Restore as new draft
          </Button>
        )}
      </div>

      {refusal === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {RESTORE_FAILED} — {refusal}
        </p>
      )}

      {open ? (
        <div className="pt-2">
          {previous === undefined ? (
            <p className="text-sm text-muted-foreground">{FIRST}</p>
          ) : (
            <WhatChanged older={previous} newer={version} label={label} />
          )}
        </div>
      ) : null}
    </li>
  )
}

/** This version against the one before it, derived while the disclosure is open. */
function WhatChanged({
  older,
  newer,
  label,
}: {
  older: VersionView
  newer: VersionView
  label: string
}) {
  const result = useMemo(() => diffSchemas(older.content, newer.content), [older, newer])
  return (
    <SchemaDiffView
      result={result}
      older={older.content}
      newer={newer.content}
      from={`v${older.number}`}
      to={`v${newer.number}`}
      label={label}
    />
  )
}
