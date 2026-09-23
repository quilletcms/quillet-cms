import { lazy, Suspense } from 'react'
import { useQuery } from '@tanstack/react-query'
import { isApiError } from '@/api/errors'
import { documentQuery, type DocumentType } from '@/api/hooks/documents'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import { copy } from '@/lib/copy'
import type { CompareItem } from '@/api/hooks/promotion'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/**
 * Behind a `lazy()` for the reason the version viewer puts it behind one:
 * `BodyDiff` carries `@codemirror/merge` and a language grammar, and this
 * screen is a table until somebody presses Show diff on one row of it.
 */
const BodyDiff = lazy(async () => ({
  default: (await import('@/components/versions/body-diff')).BodyDiff,
}))

interface CompareRowProps {
  slug: string
  /** The source environment's key. */
  from: string
  /** The target's — the environment the report is about. */
  to: string
  item: CompareItem
}

/**
 * One row's two bodies, side by side (§9.4).
 *
 * Each side is fetched through `qk.document` on its own environment, which is
 * the same cache entry the editor fills: opening a document after comparing it
 * costs nothing, and a promotion invalidates both by prefix.
 *
 * A side the report says is absent is never asked for. That is not an
 * optimisation — a `GET` for a key `added` means would 404, and a 404 here is
 * the sentence for a document that has been *deleted since the compare*, which
 * is a different thing entirely and must stay reachable.
 */
export function CompareRow({ slug, from, to, item }: CompareRowProps) {
  const wantsTarget = item.status !== 'added'
  const wantsSource = item.status !== 'removed'
  const target = useQuery({
    ...documentQuery(slug, to, item.key, item.locale),
    enabled: wantsTarget,
  })
  const source = useQuery({
    ...documentQuery(slug, from, item.key, item.locale),
    enabled: wantsSource,
  })

  const sides = [wantsTarget ? target : null, wantsSource ? source : null].filter(
    (side) => side !== null,
  )
  if (sides.some((side) => side.isPending)) {
    return <LoadingState label={copy.promote.loadingBoth} rows={4} />
  }
  const failed = sides.find((side) => side.isError)
  if (failed) {
    // A 404 on a side the report said was there is the report being out of
    // date, and no number of retries will change that answer — so the way out
    // is a new compare rather than a button that asks the same question again.
    if (isApiError(failed.error) && failed.error.status === 404) {
      return (
        <p role="alert" className="text-sm">
          {copy.promote.changedSince}
        </p>
      )
    }
    return (
      <div className="flex flex-col items-start gap-2">
        <p role="alert" className="text-sm">
          {copy.promote.couldNotLoad}
        </p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            if (wantsTarget) void target.refetch()
            if (wantsSource) void source.refetch()
          }}
        >
          {copy.tryAgain}
        </Button>
      </div>
    )
  }

  return (
    <div className="flex flex-col gap-3">
      {item.metadataDiffers ? (
        <MetadataTable left={target.data ?? null} right={source.data ?? null} to={to} from={from} />
      ) : null}
      <Suspense fallback={<LoadingState label={copy.promote.loadingBoth} rows={4} />}>
        <BodyDiff
          type={item.type as DocumentType}
          left={{
            label: versionLabel(to, item.targetVersion),
            body: target.data?.content ?? null,
            ...(wantsTarget ? {} : { absent: copy.promote.nothingIn(to) }),
          }}
          right={{
            label: versionLabel(from, item.sourceVersion),
            body: source.data?.content ?? null,
            ...(wantsSource ? {} : { absent: copy.promote.nothingIn(from) }),
          }}
        />
      </Suspense>
    </div>
  )
}

/** `main · v3`, or the environment alone where there is no version to name. */
function versionLabel(env: string, version: number | null): string {
  return version === null ? env : `${env} · v${version}`
}

/** The five fields a body hash cannot see, and which of them the two disagree about. */
const FIELDS = ['Title', 'Order', 'Tags', 'Searchable', 'Schema'] as const

function valueOf(document: DocumentView | null, field: (typeof FIELDS)[number]): string {
  if (!document) return '—'
  switch (field) {
    case 'Title':
      return document.title ?? '—'
    case 'Order':
      return String(document.order)
    case 'Tags':
      return document.tags.length === 0 ? '—' : document.tags.join(', ')
    case 'Searchable':
      return document.searchable ? 'Yes' : 'No'
    case 'Schema':
      return document.schema ?? '—'
  }
}

/**
 * What differs when the bodies do not (§9.4).
 *
 * Drawn only for a row the report marked `metadataDiffers`, because on every
 * other row it would be five fields agreeing with each other — and a table of
 * agreements above a diff is five rows of noise over the thing somebody opened
 * the row to see.
 */
function MetadataTable({
  left,
  right,
  to,
  from,
}: {
  left: DocumentView | null
  right: DocumentView | null
  to: string
  from: string
}) {
  return (
    <table aria-label="Metadata" className="w-full text-sm">
      <thead>
        <tr className="text-left text-xs text-muted-foreground">
          <th scope="col" className="py-1 pr-4 font-medium">
            Field
          </th>
          <th scope="col" className="py-1 pr-4 font-medium">
            {to}
          </th>
          <th scope="col" className="py-1 pr-4 font-medium">
            {from}
          </th>
          <th scope="col" className="py-1 font-medium">
            <span className="sr-only">Difference</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {FIELDS.map((field) => {
          const here = valueOf(left, field)
          const there = valueOf(right, field)
          return (
            <tr key={field} className="border-t">
              <th scope="row" className="py-1 pr-4 text-left font-medium">
                {field}
              </th>
              <td className="py-1 pr-4">{here}</td>
              <td className="py-1 pr-4">{there}</td>
              <td className="py-1">
                {here === there ? null : (
                  <span className="text-xs font-medium text-on-muted">differs</span>
                )}
              </td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
