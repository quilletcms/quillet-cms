import { describe, expect, it } from 'vitest'
import { ApiError, isApiError, toApiError } from '@/api/errors'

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
