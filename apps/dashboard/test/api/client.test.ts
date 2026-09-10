import { http, HttpResponse } from 'msw'
import { describe, expect, it } from 'vitest'
import { api } from '@/api/client'
import { isApiError } from '@/api/errors'
import { server } from '../msw/server'

describe('api', () => {
  it('resolves to the typed body on a 2xx', async () => {
    server.use(
      http.get('*/api/v1/auth/me', () =>
        HttpResponse.json({ id: 'u1', email: 'igor@example.com', name: 'Igor' }),
      ),
    )
    const { data } = await api.GET('/api/v1/auth/me')
    expect(data?.email).toBe('igor@example.com')
  })

  it('throws an ApiError carrying the envelope on a non-2xx', async () => {
    server.use(
      http.post('*/api/v1/projects', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not create the project.',
            fields: { slug: 'That slug is taken.' },
          },
          { status: 422 },
        ),
      ),
    )
    const call = api.POST('/api/v1/projects', {
      body: { slug: 'acme', name: 'Acme', defaultLocale: 'en', locales: ['en'] },
    })
    await expect(call).rejects.toThrow('Could not create the project.')
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.code).toBe('validation_failed')
      expect(isApiError(err) && err.fields.slug).toBe('That slug is taken.')
    })
  })

  it('substitutes a slash key into the path without escaping its slashes', async () => {
    let seen = ''
    server.use(
      http.get('*/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        const url = new URL(request.url)
        seen = url.pathname + url.search
        return HttpResponse.json({ key: 'docs/intro' })
      }),
    )
    await api.GET('/api/v1/projects/{project}/envs/{env}/documents/{key}', {
      params: {
        path: { project: 'acme', env: 'main', key: 'docs/intro' },
        query: { locale: 'en' },
      },
    })
    expect(seen).toBe('/api/v1/projects/acme/envs/main/documents/docs/intro?locale=en')
  })

  it('escapes everything in a key that is not a separator', async () => {
    let seen = ''
    server.use(
      http.get('*/api/v1/projects/:project/envs/:env/documents/*', ({ request }) => {
        seen = new URL(request.url).pathname
        return HttpResponse.json({ key: 'a b' })
      }),
    )
    await api.GET('/api/v1/projects/{project}/envs/{env}/documents/{key}', {
      params: { path: { project: 'a c', env: 'main', key: 'a b/c' } },
    })
    expect(seen).toBe('/api/v1/projects/a%20c/envs/main/documents/a%20b/c')
  })

  it('accepts a 204 without a body', async () => {
    server.use(http.post('*/api/v1/auth/logout', () => new HttpResponse(null, { status: 204 })))
    await expect(api.POST('/api/v1/auth/logout')).resolves.toMatchObject({ data: undefined })
  })
})
