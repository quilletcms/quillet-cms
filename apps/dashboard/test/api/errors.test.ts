import { describe, expect, it } from 'vitest'
import {
  ApiError,
  assetInUseMessage,
  componentInUseMessage,
  folderInUseMessage,
  inUseMessage,
  inUseRefusal,
  isApiError,
  toApiError,
} from '@/api/errors'
import { fx } from '../msw/fixtures'
import { copy } from '@/lib/copy'

describe('toApiError', () => {
  it('reads the snake-case envelope the API serves', async () => {
    const res = new Response(
      JSON.stringify({
        error: 'validation_failed',
        message: 'Could not save.',
        fields: { key: 'Taken.' },
      }),
      { status: 422, headers: { 'content-type': 'application/json' } },
    )
    const err = await toApiError(res)
    expect(err).toBeInstanceOf(ApiError)
    expect(err.status).toBe(422)
    expect(err.code).toBe('validation_failed')
    expect(err.message).toBe('Could not save.')
    expect(err.fields).toEqual({ key: 'Taken.' })
    expect(err.hasFieldErrors).toBe(true)
  })

  it('never throws on a non-JSON body and still carries the status', async () => {
    const res = new Response('<html>Bad Gateway</html>', { status: 502 })
    const err = await toApiError(res)
    expect(err.status).toBe(502)
    expect(err.code).toBe('http_502')
    expect(err.fields).toEqual({})
    expect(err.message).toMatch(/502/)
    expect(err.hasFieldErrors).toBe(false)
  })

  it('copes with an empty body', async () => {
    const err = await toApiError(new Response(null, { status: 500 }))
    expect(err.status).toBe(500)
    expect(err.code).toBe('http_500')
    expect(err.message).toMatch(/500/)
  })

  it('keeps the batch envelope’s per-key messages', async () => {
    const res = new Response(
      JSON.stringify({
        error: 'batch_forbidden',
        message: 'Some documents are outside your reach.',
        fields: { 'docs/intro': 'You may not write here.' },
      }),
      { status: 403, headers: { 'content-type': 'application/json' } },
    )
    const err = await toApiError(res)
    expect(err.code).toBe('batch_forbidden')
    expect(err.fields).toEqual({ 'docs/intro': 'You may not write here.' })
  })

  it('ignores a `fields` that is not a map of strings', async () => {
    const res = new Response(JSON.stringify({ error: 'weird', message: 'Hm.', fields: ['a'] }), {
      status: 422,
      headers: { 'content-type': 'application/json' },
    })
    expect((await toApiError(res)).fields).toEqual({})
  })

  it('narrows unknown values', () => {
    expect(isApiError(new ApiError(404, 'not_found', 'Nope', {}))).toBe(true)
    expect(isApiError(new Error('x'))).toBe(false)
    expect(isApiError(null)).toBe(false)
  })
})

/**
 * The one refusal that carries a list rather than a sentence: a delete or a
 * rename the API will not do because other documents point at this one.
 */
describe('an in-use refusal', () => {
  const inUse = (usedBy: unknown) =>
    new Response(JSON.stringify({ error: 'in_use', message: 'Referenced.', usedBy }), {
      status: 409,
      headers: { 'content-type': 'application/json' },
    })

  it('carries the referrers the API named', async () => {
    const err = await toApiError(
      inUse([
        { key: 'pages/home', locale: 'en-US' },
        { key: 'pages/about', locale: 'de-DE' },
      ]),
    )
    expect(err.code).toBe('in_use')
    expect(err.usedBy).toEqual([
      { key: 'pages/home', locale: 'en-US' },
      { key: 'pages/about', locale: 'de-DE' },
    ])
  })

  it('keeps only the entries shaped like a referrer', async () => {
    const err = await toApiError(
      inUse([{ key: 'pages/home', locale: 'en-US' }, 'pages/about', null, { key: 1 }]),
    )
    expect(err.usedBy).toEqual([{ key: 'pages/home', locale: 'en-US' }])
  })

  it('reads the locale refusal’s usedBy, which names environments rather than locales', async () => {
    const err = await toApiError(
      inUse([{ env: 'main', key: 'landing/hero' }, { env: 7, key: 'x' }, { key: 'lone' }]),
    )
    expect(err.usedBy).toEqual([
      { env: 'main', key: 'landing/hero' },
      { key: 'x' },
      { key: 'lone' },
    ])
  })

  it('is an empty list on every other failure', async () => {
    expect((await toApiError(inUse('all of them'))).usedBy).toEqual([])
    expect((await toApiError(new Response(null, { status: 500 }))).usedBy).toEqual([])
    expect(new ApiError(404, 'not_found', 'Nope', {}).usedBy).toEqual([])
  })
})

describe('inUseMessage', () => {
  const refusal = (keys: string[]) =>
    new ApiError(
      409,
      'in_use',
      'This document is referenced by other documents; remove those references first.',
      {},
      keys.map((key) => ({ key, locale: 'en-US' })),
    )

  it('names the referrers after the API’s own sentence', () => {
    expect(inUseMessage(refusal(['pages/home', 'pages/about']))).toBe(
      'This document is referenced by other documents; remove those references first. pages/home, pages/about.',
    )
  })

  it('names five and counts the rest', () => {
    const keys = ['a', 'b', 'c', 'd', 'e', 'f', 'g']
    expect(inUseMessage(refusal(keys))).toContain('a, b, c, d, e and 2 more.')
  })

  it('names a document once, however many locales point from it', () => {
    const error = new ApiError(409, 'in_use', 'Referenced.', {}, [
      { key: 'pages/home', locale: 'en-US' },
      { key: 'pages/home', locale: 'de-DE' },
    ])
    expect(inUseMessage(error)).toBe('Referenced. pages/home.')
  })

  it('is the plain message for a failure with no referrers', () => {
    expect(inUseMessage(new ApiError(500, 'internal', 'Broke.', {}))).toBe('Broke.')
    expect(inUseMessage(new Error('x'))).toBe(copy.somethingWentWrong)
  })
})

describe('inUseRefusal', () => {
  it('names lakes by name, apart from documents', () => {
    const docs = 'This document is referenced by other documents; remove those references first.'
    expect(inUseRefusal(['_lakes/checkout-errors'], docs)).toBe(
      'This copy is in the data lake checkout-errors. Remove it from that data lake first.',
    )
    expect(inUseRefusal(['_lakes/a', '_lakes/b'], docs)).toBe(
      'This copy is in the data lakes a, b. Remove it from these data lakes first.',
    )
    expect(inUseRefusal(['pages/home', '_lakes/a'], docs)).toBe(
      `${docs} pages/home. This copy is in the data lake a. Remove it from that data lake first.`,
    )
    expect(inUseRefusal(['pages/home'], docs)).toBe(`${docs} pages/home.`) // unchanged
  })

  // `_lakes/_index` is the folder's settings, not a lake called `_index`: it
  // cannot hold a reference, and if it ever did it would be named as the
  // document it is.
  it('names a key under _lakes/ that is no lake as a document', () => {
    expect(inUseRefusal(['_lakes/_index'], 'Referenced.')).toBe('Referenced. _lakes/_index.')
  })

  it('names lakes in the refusal inUseMessage builds out of a 409', () => {
    const error = new ApiError(409, 'in_use', 'Referenced.', {}, [
      { key: '_lakes/checkout-errors', locale: 'en-US' },
      { key: '_lakes/checkout-errors', locale: 'en-US' },
    ])
    expect(inUseMessage(error)).toBe(
      'This copy is in the data lake checkout-errors. Remove it from that data lake first.',
    )
  })
})

describe('assetInUseMessage', () => {
  it('keeps the environment a referrer lives in, when the envelope names one', async () => {
    const response = new Response(
      JSON.stringify({
        error: 'in_use',
        message: 'This file is used by documents; remove it from them first.',
        usedBy: [
          { env: 'main', key: 'landing/spring', locale: 'en' },
          { env: 'staging', key: 'landing/spring', locale: 'en' },
          { key: 'no/env', locale: 'en' },
        ],
      }),
      { status: 409 },
    )
    const error = await toApiError(response)
    expect(error.usedBy).toEqual([
      { env: 'main', key: 'landing/spring', locale: 'en' },
      { env: 'staging', key: 'landing/spring', locale: 'en' },
      { key: 'no/env', locale: 'en' },
    ])
    expect(assetInUseMessage(error)).toBe(
      'This file is used by documents; remove it from them first. main · landing/spring, staging · landing/spring, no/env.',
    )
  })

  it('names five referrers and counts the rest', () => {
    const usedBy = Array.from({ length: 7 }, (_, i) => ({
      env: 'main',
      key: `p/${i}`,
      locale: 'en',
    }))
    const error = new ApiError(409, 'in_use', 'Used.', {}, usedBy)
    expect(assetInUseMessage(error)).toBe(
      'Used. main · p/0, main · p/1, main · p/2, main · p/3, main · p/4 and 2 more.',
    )
  })

  it('is the plain message for a refusal that named nobody, and the fallback for a stray error', () => {
    expect(assetInUseMessage(new ApiError(409, 'in_use', 'Used.', {}))).toBe('Used.')
    expect(assetInUseMessage(new Error('x'))).toBe(copy.somethingWentWrong)
  })
})

describe('componentInUseMessage', () => {
  const refusal = (usedBy: { key: string; locale: string }[]) =>
    new ApiError(409, 'in_use', 'This component is in use.', {}, usedBy)

  it('names each row, with the locale, after the API’s own sentence', () => {
    // With the locale, unlike a document's: a component binds a *key*, so one
    // document appears once per translation bound to it, and collapsing them
    // would name a page without saying which row to open.
    expect(
      componentInUseMessage(
        refusal([
          { key: 'landing/spring', locale: 'en-US' },
          { key: 'landing/spring', locale: 'de-DE' },
        ]),
      ),
    ).toBe('This component is in use. landing/spring (en-US), landing/spring (de-DE).')
  })

  it('names five and counts the rest, because a dialog is a paragraph', () => {
    const usedBy = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((key) => ({ key, locale: 'en-US' }))
    expect(componentInUseMessage(refusal(usedBy))).toBe(
      'This component is in use. a (en-US), b (en-US), c (en-US), d (en-US), e (en-US) and 2 more.',
    )
  })

  it('says only the rule where the refusal named nothing', () => {
    expect(componentInUseMessage(refusal([]))).toBe('This component is in use.')
  })

  it('has something to say about a failure that is not an API refusal', () => {
    expect(componentInUseMessage(new Error('offline'))).toBe('Could not delete this component.')
  })
})

/**
 * The one `in_use` that counts rather than names: a folder's non-empty
 * delete (Task 8, spec §8) has no referrers to list, only a file count and a
 * subfolder count, so it is `contains` rather than `usedBy` that carries the
 * refusal's substance.
 */
describe('a folder in-use refusal', () => {
  const notEmpty = (contains: unknown) =>
    new Response(
      JSON.stringify({ error: 'in_use', message: 'This folder is not empty.', contains }),
      { status: 409, headers: { 'content-type': 'application/json' } },
    )

  it('carries the counts the API named', async () => {
    const err = await toApiError(notEmpty({ files: 1, folders: 2 }))
    expect(err.code).toBe('in_use')
    expect(err.contains).toEqual({ files: 1, folders: 2 })
  })

  it('is a real zero rather than nothing to say, so it is still rendered', async () => {
    const err = await toApiError(notEmpty({ files: 0, folders: 3 }))
    expect(err.contains).toEqual({ files: 0, folders: 3 })
  })

  it('drops a body that disagrees with the contract rather than passing NaN through', async () => {
    expect((await toApiError(notEmpty({ files: 1 }))).contains).toBeNull()
    expect((await toApiError(notEmpty({ files: '1', folders: 2 }))).contains).toBeNull()
    expect((await toApiError(notEmpty(null))).contains).toBeNull()
  })

  it('is null on every other failure', async () => {
    expect((await toApiError(new Response(null, { status: 500 }))).contains).toBeNull()
    expect(new ApiError(404, 'not_found', 'Nope', {}).contains).toBeNull()
  })
})

/**
 * The one 409 on an upload that is not a failure: the same bytes are already
 * in the project with the other visibility, and the upload said which one it
 * wanted. The envelope carries that file, so the queue can offer it without
 * a second request.
 */
describe('a visibility-mismatch refusal', () => {
  it('reads the existing file and the requested visibility off a visibility_mismatch', async () => {
    const asset = fx.assetView({ id: 'a1', visibility: 'public' })
    const error = await toApiError(
      new Response(
        JSON.stringify({
          error: 'visibility_mismatch',
          message: 'This file already exists as Public. You requested Private.',
          requestedVisibility: 'private',
          asset,
        }),
        { status: 409, headers: { 'content-type': 'application/json' } },
      ),
    )
    expect(error.code).toBe('visibility_mismatch')
    expect(error.visibilityMismatch).toEqual({ asset, requestedVisibility: 'private' })
  })

  it('has no visibility mismatch on any other envelope', async () => {
    const error = await toApiError(
      new Response(JSON.stringify({ error: 'in_use', message: 'x', usedBy: [] }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      }),
    )
    expect(error.visibilityMismatch).toBeNull()
  })
})

describe('folderInUseMessage', () => {
  const refusal = (contains: { files: number; folders: number } | null) =>
    new ApiError(409, 'in_use', 'This folder is not empty.', {}, [], undefined, contains)

  it('counts a file and a subfolder together', () => {
    expect(folderInUseMessage(refusal({ files: 1, folders: 2 }))).toBe(
      'This folder is not empty. It holds 1 file and 2 folders. Empty it first.',
    )
  })

  it('pluralises each count on its own, and leaves out whichever is zero', () => {
    expect(folderInUseMessage(refusal({ files: 1, folders: 0 }))).toBe(
      'This folder is not empty. It holds 1 file. Empty it first.',
    )
    expect(folderInUseMessage(refusal({ files: 0, folders: 1 }))).toBe(
      'This folder is not empty. It holds 1 folder. Empty it first.',
    )
    expect(folderInUseMessage(refusal({ files: 3, folders: 5 }))).toBe(
      'This folder is not empty. It holds 3 files and 5 folders. Empty it first.',
    )
  })

  it('is the plain message where there is no count to add, and the fallback for a stray error', () => {
    expect(folderInUseMessage(refusal(null))).toBe('This folder is not empty.')
    expect(folderInUseMessage(new Error('x'))).toBe(copy.somethingWentWrong)
  })

  // Both counts zero is a different envelope from `contains: null` — the API
  // said something, and what it said adds up to nothing to name. A sentence
  // is still owed, so it falls back to the envelope's own rather than
  // trailing off into "It holds . Empty it first."
  it('says nothing about the contents when the counts add up to nothing', () => {
    expect(folderInUseMessage(refusal({ files: 0, folders: 0 }))).toBe('This folder is not empty.')
  })
})
