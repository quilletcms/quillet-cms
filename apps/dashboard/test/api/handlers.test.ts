import { describe, expect, it } from 'vitest'
import { api } from '@/api/client'
import { isApiError } from '@/api/errors'
import { fx } from '../msw/fixtures'
import { PASSWORD } from '../msw/handlers'
import { state } from '../msw/state'

const acme = { project: 'acme', env: 'main' }

describe('resetFixtures', () => {
  it('sees the world a previous test left behind put back', async () => {
    state.me = null
    state.projects = []
    await expect(api.GET('/api/v1/auth/me')).rejects.toMatchObject({ status: 401 })
  })

  it('starts again from the seed', async () => {
    const { data } = await api.GET('/api/v1/auth/me')
    expect(data).toEqual(fx.user)
    const { data: projects } = await api.GET('/api/v1/projects')
    expect(projects?.map((project) => project.slug)).toEqual(['acme'])
  })
})

describe('auth handlers', () => {
  it('signs in with the one password it accepts', async () => {
    state.me = null
    await expect(api.GET('/api/v1/auth/me')).rejects.toMatchObject({
      status: 401,
      code: 'unauthorized',
      message: 'Sign in to continue.',
    })
    const { data } = await api.POST('/api/v1/auth/login', {
      body: { email: fx.user.email, password: PASSWORD },
    })
    expect(data).toEqual(fx.user)
    await expect(api.GET('/api/v1/auth/me')).resolves.toMatchObject({ data: fx.user })
  })

  it('refuses the wrong password without saying which half was wrong', async () => {
    state.me = null
    await expect(
      api.POST('/api/v1/auth/login', { body: { email: fx.user.email, password: 'nope' } }),
    ).rejects.toMatchObject({ status: 401, message: 'That email and password do not match.' })
  })

  it('logs out', async () => {
    await api.POST('/api/v1/auth/logout')
    expect(state.me).toBeNull()
  })
})

describe('document handlers', () => {
  const path = '/api/v1/projects/{project}/envs/{env}/documents/{key}' as const

  it('reads a document by its slash key', async () => {
    const { data } = await api.GET(path, {
      params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en' } },
    })
    expect(data?.title).toBe('Intro')
    expect(data?.publishedVersion).toBe(1)
  })

  it('404s on a key nothing was stored under', async () => {
    await expect(
      api.GET(path, { params: { path: { ...acme, key: 'docs/nope' } } }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found' })
  })

  it('increments the version and appends history on a write', async () => {
    const { data } = await api.PUT(path, {
      params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en' } },
      body: { type: 'md', content: '# Intro, revised', message: 'Tidy up' },
    })
    expect(data?.version).toBe(3)
    const { data: versions } = await api.GET(
      '/api/v1/projects/{project}/envs/{env}/versions/{key}',
      { params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en' } } },
    )
    expect(versions?.[0]).toMatchObject({ number: 3, message: 'Tidy up' })
  })

  it('treats a write of the same content as a no-op', async () => {
    const first = await api.PUT(path, {
      params: { path: { ...acme, key: 'docs/intro' } },
      body: { type: 'md', content: 'same' },
    })
    const second = await api.PUT(path, {
      params: { path: { ...acme, key: 'docs/intro' } },
      body: { type: 'md', content: 'same' },
    })
    expect(second.data?.version).toBe(first.data?.version)
  })

  it('lists a prefix in one locale, without the bodies', async () => {
    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'landing/', locale: 'en' } },
    })
    expect(data?.items.map((item) => item.key)).toEqual(['landing/hero'])
    expect(data?.items[0]).not.toHaveProperty('content')
    expect(data?.nextCursor).toBeNull()
  })

  it('deletes, and then cannot find', async () => {
    await api.DELETE(path, { params: { path: { ...acme, key: 'landing/hero' } } })
    await expect(
      api.GET(path, { params: { path: { ...acme, key: 'landing/hero' } } }),
    ).rejects.toMatchObject({ status: 404 })
  })
})

describe('publishing handlers', () => {
  it('moves the pointer, and says `unchanged` the second time', async () => {
    const call = () =>
      api.POST('/api/v1/projects/{project}/envs/{env}/publish', {
        params: { path: acme },
        body: { documents: [{ key: 'landing/hero', locale: 'en' }] },
      })
    expect((await call()).data?.results[0]).toMatchObject({ status: 'published', version: 1 })
    expect((await call()).data?.results[0]).toMatchObject({ status: 'unchanged' })
  })

  it('refuses the whole batch, keyed by the document that is missing', async () => {
    const call = api.POST('/api/v1/projects/{project}/envs/{env}/unpublish', {
      params: { path: acme },
      body: { documents: [{ key: 'docs/gone' }] },
    })
    await expect(call).rejects.toMatchObject({ status: 422 })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.fields['docs/gone']).toBe('Document not found.')
    })
  })
})

describe('key handlers', () => {
  it('shows the secret once, and only on the mint', async () => {
    const { data } = await api.POST('/api/v1/projects/{project}/keys', {
      params: { path: { project: 'acme' } },
      body: { name: 'Deploy', kind: 'cli', scopes: ['content:read'] },
    })
    expect(data?.secret).toBe('qs_once')
    const { data: keys } = await api.GET('/api/v1/projects/{project}/keys', {
      params: { path: { project: 'acme' } },
    })
    expect(keys?.map((key) => key.name)).toEqual(['CI', 'Deploy'])
    expect(keys?.every((key) => !('secret' in key))).toBe(true)
  })

  it('refuses a delivery key with no environment', async () => {
    const call = api.POST('/api/v1/projects/{project}/keys', {
      params: { path: { project: 'acme' } },
      body: { name: 'Site', kind: 'delivery', scopes: ['content:read'] },
    })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.env).toBe(
        'A delivery key must be bound to an environment.',
      )
    })
    await expect(call).rejects.toMatchObject({ status: 422 })
  })

  it('revokes by the public key id', async () => {
    await api.DELETE('/api/v1/projects/{project}/keys/{keyId}', {
      params: { path: { project: 'acme', keyId: fx.keyView.keyId } },
    })
    expect(state.keys[0].revokedAt).not.toBeNull()
  })
})

describe('member handlers', () => {
  it('refuses to remove the last owner, under the field the form shows', async () => {
    state.members = [fx.member]
    const call = api.DELETE('/api/v1/projects/{project}/members/{userId}', {
      params: { path: { project: 'acme', userId: 'u1' } },
    })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.userId).toBe(
        'A project must keep at least one owner. Add another owner first.',
      )
    })
    await expect(call).rejects.toMatchObject({ status: 422 })
  })

  it('removes a member who is not the last owner', async () => {
    await api.DELETE('/api/v1/projects/{project}/members/{userId}', {
      params: { path: { project: 'acme', userId: 'u2' } },
    })
    expect(state.members.map((member) => member.userId)).toEqual(['u1'])
  })

  it('hides the team from a viewer', async () => {
    state.role = 'viewer'
    await expect(
      api.GET('/api/v1/projects/{project}/members', { params: { path: { project: 'acme' } } }),
    ).rejects.toMatchObject({ status: 403, code: 'forbidden' })
  })

  it('404s on a project the caller cannot see, rather than confirming it exists', async () => {
    await expect(
      api.GET('/api/v1/projects/{project}', { params: { path: { project: 'other' } } }),
    ).rejects.toMatchObject({ status: 404, message: 'No such project.' })
  })
})
