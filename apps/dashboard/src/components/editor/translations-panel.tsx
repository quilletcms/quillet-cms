import { useId } from 'react'
import { Link } from '@tanstack/react-router'
import { useMarkReviewed, useTranslations } from '@/api/hooks/translations'
import { isApiError } from '@/api/errors'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Alert, AlertAction, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { relativeTime } from '@/lib/relative-time'
import type { components } from '@/api/schema'

type TranslationStatus = components['schemas']['TranslationStatus']
type ReviewStatus = NonNullable<TranslationStatus['review']>

const STATE_LABEL: Record<TranslationStatus['state'], string> = {
  source: 'Source',
  missing: 'Missing',
  partial: 'Partial',
  translated: 'Translated',
}

/** What every screen that shows this has to say: it is not about what is live. */
const ON_DRAFTS = 'Measured on drafts.'

const SAVE_FIRST = 'Save your changes first.'

/**
 * Why this translation needs another look, in the words an editor can act on.
 *
 * A sentence per reason rather than a word, because the four reasons send
 * somebody to four different places: the source, this translation, the
 * project's locales, or nothing at all. The source's version numbers are in
 * the sentence because "the source changed" is not actionable until you know
 * which change.
 */
function explain(review: ReviewStatus): string {
  switch (review.reason) {
    case 'never':
      return 'Not yet reviewed against the source.'
    case 'source-changed':
      return `Needs review: the source changed since this translation was reviewed (reviewed against v${review.reviewedSourceVersion}; the source is v${review.sourceVersion} now).`
    case 'translation-changed':
      return 'Needs review: this translation was edited after it was reviewed.'
    case 'source-removed':
      return 'Needs review: the source was removed.'
    case 'source-locale-changed':
      return 'Needs review: the project’s source locale changed.'
    case null:
      return `Reviewed against source v${review.reviewedSourceVersion}${
        review.reviewedAt ? ` ${relativeTime(review.reviewedAt)}` : ''
      }.`
  }
}

interface TranslationsPanelProps {
  slug: string
  env: string
  documentKey: string
  /** The locale on screen, so the list can say which row is this one. */
  locale: string
  /** Where the source is, for the link that opens it beside this. */
  defaultLocale: string
  /** Whether the open document has unsaved edits; a review of those is a lie. */
  dirty: boolean
}

/**
 * Every locale of this document, how complete each is, and whether it still
 * reflects the source it was reviewed against (feature review F3, §3).
 *
 * The answer to "what is still untranslated?" without opening each locale:
 * the inherited-fields panel answers it for the locale on screen, and this is
 * the same measure — the API's, from the same merge — for all of them. A
 * missing locale links to the address that offers to start it, which is the
 * same link the locale switcher would follow.
 *
 * Completeness and review are two badges rather than one word, because they
 * are two facts: a translation can be complete and still be a translation of
 * last week's source. Only the locale *on screen* gets the explanation and the
 * action, because that is the one somebody can do something about right now.
 *
 * Each row is a link rather than a button because it is navigation: the
 * address changes, and the address is something a person can send.
 */
export function TranslationsPanel({
  slug,
  env,
  documentKey,
  locale,
  defaultLocale,
  dirty,
}: TranslationsPanelProps) {
  const query = useTranslations(slug, env, documentKey)
  const markReviewed = useMarkReviewed(slug, env)
  const headingId = useId()
  const hintId = useId()

  const open = query.data?.locales.find((row) => row.locale === locale)
  const review = open?.review ?? null
  // A source that is not there, or a translation that has never been saved,
  // has no pair of version numbers to claim — and the API would refuse the
  // claim anyway. The explanation still stands; only the action goes.
  const claimable =
    review !== null && review.sourceVersion !== null && open !== undefined && open.version !== null
  const conflict = isApiError(markReviewed.error) && markReviewed.error.code === 'conflict'

  return (
    <section aria-labelledby={headingId} className="flex min-w-0 flex-col gap-2">
      <h3 id={headingId} className="font-heading text-sm font-medium">
        Translations
      </h3>

      {query.isPending ? (
        <LoadingState label="Loading translations" rows={2} />
      ) : query.isError ? (
        <ErrorState
          error={query.error}
          onRetry={() => void query.refetch()}
          className="px-3 py-6"
        />
      ) : (
        <>
          <ul className="flex flex-col gap-1">
            {query.data.locales.map((row) => (
              <li key={row.locale} className="flex flex-wrap items-center gap-1.5 text-sm">
                <Link
                  to="."
                  search={(previous) => ({ ...previous, locale: row.locale })}
                  // Said here rather than left to the router: the address on
                  // screen need not carry a `?locale=` at all, so the default
                  // locale's row would otherwise be the one row that never
                  // marks itself. The router only ever sets the same `page`.
                  aria-current={row.locale === locale ? 'page' : undefined}
                  className="font-mono text-xs underline-offset-4 hover:underline aria-[current]:font-medium"
                >
                  {row.locale}
                </Link>
                <Badge
                  variant={
                    row.state === 'missing' || row.state === 'partial' ? 'outline' : 'secondary'
                  }
                >
                  {STATE_LABEL[row.state]}
                </Badge>
                {/* Beside completeness, never instead of it: the source locale
                    and a locale with no row have nothing to review. */}
                {row.review ? (
                  <Badge variant={row.review.needed ? 'outline' : 'secondary'}>
                    {row.review.needed ? 'Needs review' : 'Reviewed'}
                  </Badge>
                ) : null}
                {/* Only for a partial one: a count beside "Translated" would be
                    a zero, and beside "Missing" it would be the whole document. */}
                {row.state === 'partial' ? (
                  <span className="text-xs text-muted-foreground">
                    {`${row.fallbacks.length} field${row.fallbacks.length === 1 ? '' : 's'} inherited`}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>

          {review === null ? null : (
            <div className="flex flex-col gap-2 border-t pt-2 text-sm">
              <p>{explain(review)}</p>
              <p className="text-xs text-muted-foreground">{ON_DRAFTS}</p>

              {conflict ? (
                <Alert variant="destructive">
                  <AlertTitle>{(markReviewed.error as Error).message}</AlertTitle>
                  <AlertAction>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        markReviewed.reset()
                        void query.refetch()
                      }}
                    >
                      Refresh
                    </Button>
                  </AlertAction>
                </Alert>
              ) : null}

              <div className="flex flex-wrap items-center gap-2">
                {/* A new tab, because the point is to read the two side by
                    side: following the link in this one would take the
                    translation off the screen it is being compared with. */}
                <Link
                  to="."
                  search={(previous) => ({ ...previous, locale: defaultLocale })}
                  target="_blank"
                  rel="noopener"
                  className="text-xs underline underline-offset-4"
                >
                  Open the source
                </Link>
                {review.needed && claimable ? (
                  <>
                    {/* `aria-disabled` rather than `disabled`, the trade Publish
                        makes: a keyboard user can still land on it and hear why
                        it does nothing. The click is refused here instead. */}
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-disabled={dirty || markReviewed.isPending || undefined}
                      className="aria-disabled:opacity-70"
                      aria-describedby={dirty ? hintId : undefined}
                      onClick={() => {
                        if (dirty || markReviewed.isPending) return
                        markReviewed.mutate({
                          key: documentKey,
                          locale,
                          sourceVersion: review.sourceVersion!,
                          version: open.version!,
                        })
                      }}
                    >
                      Mark reviewed
                    </Button>
                    {dirty ? (
                      <span id={hintId} className="sr-only">
                        {SAVE_FIRST}
                      </span>
                    ) : null}
                  </>
                ) : null}
              </div>
            </div>
          )}
        </>
      )}
    </section>
  )
}
