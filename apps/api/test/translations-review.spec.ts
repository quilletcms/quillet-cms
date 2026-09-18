import { reviewVerdict } from '../src/documents/translations-review'

const reviewed = {
  sourceLocale: 'en-US',
  sourceVersion: 3,
  version: 2,
  reviewedBy: 'user:u1',
  reviewedAt: new Date('2026-09-18T10:00:00Z'),
}
const base = { defaultLocale: 'en-US', sourceVersion: 3, sourceLive: true, version: 2 }

describe('reviewVerdict', () => {
  it('needs review when nothing was ever reviewed', () => {
    expect(reviewVerdict({ ...base, review: null })).toMatchObject({
      needed: true,
      reason: 'never',
      reviewedSourceVersion: null,
      sourceVersion: 3,
    })
  })

  it('is reviewed when both versions are the ones reviewed', () => {
    expect(reviewVerdict({ ...base, review: reviewed })).toMatchObject({
      needed: false,
      reason: null,
      reviewedSourceVersion: 3,
      reviewedVersion: 2,
      reviewedBy: 'user:u1',
    })
  })

  it('needs review when the source moved on', () => {
    expect(reviewVerdict({ ...base, review: reviewed, sourceVersion: 5 })).toMatchObject({
      needed: true,
      reason: 'source-changed',
      sourceVersion: 5,
    })
  })

  it('needs review when the translation itself was edited since', () => {
    expect(reviewVerdict({ ...base, review: reviewed, version: 3 })).toMatchObject({
      needed: true,
      reason: 'translation-changed',
    })
  })

  it('names the source first when both moved', () => {
    expect(reviewVerdict({ ...base, review: reviewed, sourceVersion: 4, version: 3 }).reason).toBe(
      'source-changed',
    )
  })

  it('needs review when the source is gone', () => {
    expect(
      reviewVerdict({ ...base, review: reviewed, sourceLive: false, sourceVersion: null }).reason,
    ).toBe('source-removed')
  })

  it('needs review when the default locale is no longer the one reviewed against', () => {
    expect(reviewVerdict({ ...base, review: reviewed, defaultLocale: 'fr-FR' }).reason).toBe(
      'source-locale-changed',
    )
  })

  // The precedence the reasons are decided in, pinned end to end: a removed
  // source outranks a changed locale, which outranks a changed source, which
  // outranks a changed translation. Each of those cases alone is above; this
  // is what says which sentence an editor reads when several are true at once.
  it('reports the most fundamental reason first when several apply', () => {
    const all = {
      review: reviewed,
      defaultLocale: 'fr-FR',
      sourceVersion: null,
      sourceLive: false,
      version: 9,
    }
    expect(reviewVerdict(all).reason).toBe('source-removed')
    expect(reviewVerdict({ ...all, sourceLive: true, sourceVersion: 5 }).reason).toBe(
      'source-locale-changed',
    )
    expect(
      reviewVerdict({ ...all, sourceLive: true, sourceVersion: 5, defaultLocale: 'en-US' }).reason,
    ).toBe('source-changed')
  })

  // A source change need not mean a rewrite: reviewing again at the *new*
  // source version with the translation untouched is a complete answer, and
  // the verdict has to accept it or "unchanged review" is unreachable.
  it('accepts a review taken against a newer source with the translation unchanged', () => {
    const review = { ...reviewed, sourceVersion: 5 }
    expect(reviewVerdict({ ...base, review, sourceVersion: 5 })).toMatchObject({
      needed: false,
      reason: null,
      reviewedSourceVersion: 5,
      reviewedVersion: 2,
    })
  })

  it('carries the reviewer and the time through for a review that still stands', () => {
    expect(reviewVerdict({ ...base, review: reviewed })).toEqual({
      needed: false,
      reason: null,
      reviewedSourceVersion: 3,
      reviewedVersion: 2,
      reviewedBy: 'user:u1',
      reviewedAt: reviewed.reviewedAt,
      sourceVersion: 3,
    })
  })

  it('says nothing was reviewed when nothing was', () => {
    expect(
      reviewVerdict({ ...base, review: null, sourceVersion: null, sourceLive: false }),
    ).toEqual({
      needed: true,
      reason: 'never',
      reviewedSourceVersion: null,
      reviewedVersion: null,
      reviewedBy: null,
      reviewedAt: null,
      sourceVersion: null,
    })
  })
})
