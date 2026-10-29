import { http, HttpResponse } from 'msw'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api, setUnauthorizedHandler } from '@/api/client'
import { isApiError } from '@/api/errors'
import { server } from '../msw/server'

const unauthorized = () =>
  HttpResponse.json({ error: 'unauthorized', message: 'Sign in to continue.' }, { status: 401 })

describe('api', () => {
  it('resolves to the typed body on a 2xx', async () => {
    server.use(
      http.get('*/api/v1/auth/me', () =>
        HttpResponse.json({
          kind: 'user',
          id: 'u1',
          email: 'igor@example.com',
          name: 'Igor',
          via: 'session',
          hasPassword: true,
        }),
      ),
    )
    const { data } = await api.GET('/api/v1/auth/me')
    // `auth/me` answers for a person or for a key, so the body is a union and
    // reading an email off it means saying which half arrived first.
    expect(data?.kind === 'user' && data.email).toBe('igor@example.com')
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
      body: { slug: 'acme', name: 'Acme', defaultLocale: 'en-US', locales: ['en-US'] },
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
        query: { locale: 'en-US' },
      },
    })
    expect(seen).toBe('/api/v1/projects/acme/envs/main/documents/docs/intro?locale=en-US')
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

describe('the session handler', () => {
  afterEach(() => setUnauthorizedHandler(null))

  it('reports a 401 from an ordinary route, and still throws it', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    server.use(http.get('*/api/v1/projects', unauthorized))
    // Both: the person is moved to the sign-in page, and the query that asked
    // still learns it failed rather than sitting on a success it never had.
    await expect(api.GET('/api/v1/projects')).rejects.toThrow('Sign in to continue.')
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
  })

  it('leaves the 401 from the sign-in form to the form that asked', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    server.use(http.post('*/api/v1/auth/login', unauthorized))
    await expect(
      api.POST('/api/v1/auth/login', { body: { email: 'igor@example.com', password: 'no' } }),
    ).rejects.toThrow('Sign in to continue.')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('leaves the 401 from the sign-up form alone too', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    server.use(http.post('*/api/v1/auth/register', unauthorized))
    await expect(
      api.POST('/api/v1/auth/register', {
        body: { email: 'ada@example.com', password: 'a long enough one', name: 'Ada' },
      }),
    ).rejects.toThrow('Sign in to continue.')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  // The route guard makes this call and answers its 401 with a redirect that
  // carries the location it interrupted. A second redirect from here would race
  // it and arrive with the location the person is leaving instead.
  it('leaves the 401 from the session route to the guard', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    server.use(http.get('*/api/v1/auth/me', unauthorized))
    await expect(api.GET('/api/v1/auth/me')).rejects.toThrow('Sign in to continue.')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('says nothing about a failure that is not a 401', async () => {
    const onUnauthorized = vi.fn()
    setUnauthorizedHandler(onUnauthorized)
    server.use(
      http.get('*/api/v1/projects', () =>
        HttpResponse.json({ error: 'forbidden', message: 'Not yours.' }, { status: 403 }),
      ),
    )
    await expect(api.GET('/api/v1/projects')).rejects.toThrow('Not yours.')
    expect(onUnauthorized).not.toHaveBeenCalled()
  })
})
