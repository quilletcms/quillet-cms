import type { TranslationReview } from './schemas/document.schema'
import type { ReviewStatus } from './views'

/** Everything the verdict is decided from, all of it read in one place. */
export type ReviewInput = {
  /** What is written on the translation's row, or null if nobody ever looked. */
  review: TranslationReview | null
  /** The project's default locale *now*. */
  defaultLocale: string
  /** The source's current version, or null when there is no live source row. */
  sourceVersion: number | null
  /** Whether the source row is still there, rather than soft-deleted or absent. */
  sourceLive: boolean
  /** The translation's own current version. */
  version: number | null
}

/**
 * Whether a translation still reflects the source it was reviewed against.
 *
 * A review names two version numbers — the source's and the translation's —
 * and either moving on is a reason to look again. Version numbers rather than
 * content hashes: a version is appended only when content changes, so a
 * metadata save cannot flag a review, and a number reads on screen as
 * "reviewed against v3; the source is v5 now" where a hash would not.
 *
 * Conservative on purpose. Any source content change flags, including a
 * restore of an older version (which is a new version number), because
 * deciding whether a particular field change matters to a particular
 * translation is a judgement this cannot make — and the screen says which
 * change it is reacting to, so an editor can dismiss it in one click.
 *
 * Pure, and separate from the service, because it is the one rule three
 * surfaces read: the translations view, the work queue, and the review route's
 * own answer. Precedence runs from the most fundamental reason down — a
 * removed source, then a moved default locale, then a changed source, then a
 * changed translation — so an editor is told the thing they have to deal with
 * first rather than the last condition a chain of ifs happened to test.
 */
export function reviewVerdict(input: ReviewInput): ReviewStatus {
  const { review } = input
  const reviewed = {
    reviewedSourceVersion: review?.sourceVersion ?? null,
    reviewedVersion: review?.version ?? null,
    reviewedBy: review?.reviewedBy ?? null,
    reviewedAt: review?.reviewedAt ?? null,
    sourceVersion: input.sourceVersion,
  }
  const needs = (reason: ReviewStatus['reason']): ReviewStatus => ({
    ...reviewed,
    needed: true,
    reason,
  })

  if (review === null) return needs('never')
  if (!input.sourceLive) return needs('source-removed')
  if (review.sourceLocale !== input.defaultLocale) return needs('source-locale-changed')
  if (review.sourceVersion !== input.sourceVersion) return needs('source-changed')
  if (review.version !== input.version) return needs('translation-changed')
  return { ...reviewed, needed: false, reason: null }
}
