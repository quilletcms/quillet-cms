import { describe, expect, it } from 'vitest'
import { api } from '@/api/client'
import { isApiError } from '@/api/errors'
import { fx } from '../msw/fixtures'
import { PASSWORD } from '../msw/handlers'
import { resetFixtures, state } from '../msw/state'

const acme = { project: 'acme', env: 'main' }

describe('resetFixtures', () => {
  it('sees the world a previous test left behind put back', async () => {
    state.me = null
    state.projects = []
    await expect(api.GET('/api/v1/auth/me')).rejects.toMatchObject({ status: 401 })
  })

  it('hands back a clean row after a handler wrote through one', async () => {
    await api.DELETE('/api/v1/projects/{project}/keys/{keyId}', {
      params: { path: { project: 'acme', keyId: fx.keyView.keyId } },
    })
    expect(state.keys[0].revokedAt).not.toBeNull()

    resetFixtures()

    // The seeded row, and the fixture it was copied from, are both untouched:
    // seeding by reference would have let the revoke above outlive this test.
    expect(state.keys[0].revokedAt).toBeNull()
    expect(fx.keyView.revokedAt).toBeNull()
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
    expect(versions?.items[0]).toMatchObject({ number: 3, message: 'Tidy up' })
    expect(versions?.nextCursor).toBeNull()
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

  it('carries a refusal of the body as a whole under _form', async () => {
    // A request body that is not an object at all: nothing in it has a path,
    // so the one message goes where a form's banner will find it.
    const put = api.PUT(path, {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en' } },
      body: ['not', 'an', 'object'] as never,
    })
    await expect(put).rejects.toMatchObject({ status: 422, code: 'validation_failed' })
    await put.catch((err: unknown) => {
      expect(isApiError(err) && err.fields).toEqual({
        _form: 'Invalid input: expected object, received array',
      })
    })
    expect(state.documents.get('landing/hero@en')?.version).toBe(1)
  })

  describe('with an If-Match', () => {
    const hero = { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en' } }

    it('refuses a PUT whose If-Match names a hash that is no longer the head', async () => {
      const put = api.PUT(path, {
        // Well-formed and not the head: the hash of a version this is not.
        params: { ...hero, header: { 'If-Match': 'W/"0badcafe"' } },
        body: { type: 'json', content: { title: 'Nope' } },
      })
      await expect(put).rejects.toMatchObject({
        status: 409,
        code: 'conflict',
        message:
          'This document has changed since you opened it. Reload it and apply your change again.',
      })
      // Nothing was written.
      expect(state.documents.get('landing/hero@en')?.content).toEqual({ title: 'Hello' })
    })

    it('saves when the If-Match names the head, quoted either way', async () => {
      const head = state.documents.get('landing/hero@en')!.contentHash
      const { data } = await api.PUT(path, {
        params: { ...hero, header: { 'If-Match': `W/"${head}"` } },
        body: { type: 'json', content: { title: 'Mine' } },
      })
      expect(data?.version).toBe(2)
      const again = await api.PUT(path, {
        params: { ...hero, header: { 'If-Match': `"${data?.contentHash}"` } },
        body: { type: 'json', content: { title: 'Mine again' } },
      })
      expect(again.data?.version).toBe(3)
    })

    it('refuses any If-Match at all on a document that does not exist', async () => {
      const put = api.PUT(path, {
        params: { path: { ...acme, key: 'landing/new' }, header: { 'If-Match': 'W/"abc"' } },
        body: { type: 'json', content: { title: 'New' } },
      })
      await expect(put).rejects.toMatchObject({ status: 409, code: 'conflict' })
      expect(state.documents.has('landing/new@en')).toBe(false)
    })

    it('refuses an If-Match this API could never have issued, under _form', async () => {
      for (const header of ['*', 'not-an-etag', 'W/"a", W/"b"', 'w/"abc"']) {
        const put = api.PUT(path, {
          params: { ...hero, header: { 'If-Match': header } },
          body: { type: 'json', content: { title: 'Nope' } },
        })
        await expect(put).rejects.toMatchObject({ status: 422, code: 'validation_failed' })
        await put.catch((err: unknown) => {
          expect(isApiError(err) && err.fields._form).toBe(
            'Send If-Match as W/"<contentHash>", quoting a contentHash this API gave you. ' +
              'Leave the header off to save over whatever is there.',
          )
        })
      }
      expect(state.documents.get('landing/hero@en')?.version).toBe(1)
    })
  })

  it('lists a prefix in one locale, without the bodies', async () => {
    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'landing/', locale: 'en' } },
    })
    expect(data?.items.map((item) => item.key)).toEqual(['landing/hero'])
    expect(data?.items[0]).not.toHaveProperty('content')
    expect(data?.nextCursor).toBeNull()
  })

  it('lists by key then locale, whatever the orders say', async () => {
    const put = (key: string, locale: string, order: number) =>
      api.PUT(path, {
        params: { path: { ...acme, key }, query: { locale } },
        body: { type: 'text', content: `${key}@${locale}`, order },
      })
    // Orders chosen to disagree with the keys: sorting by `order` would put
    // `zeta/last` first and interleave the two locales of `alpha/first`.
    await put('zeta/last', 'en', -5)
    await put('alpha/first', 'en', 9)
    await put('alpha/first', 'de', 7)

    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'alpha/' } },
    })
    expect(data?.items.map((item) => `${item.key}@${item.locale}`)).toEqual([
      'alpha/first@de',
      'alpha/first@en',
    ])

    const { data: all } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { locale: 'en' } },
    })
    // The schemas are documents like any other and are listed like any other;
    // only a folder's `_index` is kept out.
    expect(all?.items.map((item) => item.key)).toEqual([
      '_schemas/cta',
      '_schemas/hero',
      'alpha/first',
      'docs/intro',
      'landing/hero',
      'zeta/last',
    ])
  })

  it('keeps a folder’s `_index` out of the listing but readable on its own', async () => {
    await api.PUT(path, {
      params: { path: { ...acme, key: 'docs/_index' }, query: { locale: 'en' } },
      body: { type: 'json', content: { searchable: false } },
    })

    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'docs/' } },
    })
    expect(data?.items.map((item) => item.key)).toEqual(['docs/intro'])

    const { data: index } = await api.GET(path, {
      params: { path: { ...acme, key: 'docs/_index' }, query: { locale: 'en' } },
    })
    expect(index?.content).toEqual({ searchable: false })
  })

  it('deletes, and then cannot find', async () => {
    await api.DELETE(path, { params: { path: { ...acme, key: 'landing/hero' } } })
    await expect(
      api.GET(path, { params: { path: { ...acme, key: 'landing/hero' } } }),
    ).rejects.toMatchObject({ status: 404 })
  })
})

describe('version handlers', () => {
  const versions = '/api/v1/projects/{project}/envs/{env}/versions/{key}' as const
  const intro = { path: { ...acme, key: 'docs/intro' } }

  it('pages newest first, and never sends bodies unless asked', async () => {
    const first = (
      await api.GET(versions, { params: { ...intro, query: { locale: 'en', limit: '1' } } })
    ).data!
    expect(first.items.map((item) => item.number)).toEqual([2])
    expect(first.items[0]).not.toHaveProperty('content')
    expect(first.nextCursor).not.toBeNull()

    const second = (
      await api.GET(versions, {
        params: { ...intro, query: { locale: 'en', limit: '1', cursor: first.nextCursor! } },
      })
    ).data!
    expect(second.items.map((item) => item.number)).toEqual([1])
    // The last page says so, rather than handing out a cursor to an empty one.
    expect(second.nextCursor).toBeNull()
  })

  it('includes the bodies with bodies=1', async () => {
    const { data } = await api.GET(versions, {
      params: { ...intro, query: { locale: 'en', bodies: '1' } },
    })
    expect(data?.items.map((item) => item.content)).toEqual(['# Intro', '# Intro'])
  })

  it('refuses a cursor it did not hand out, and a limit outside 1..100', async () => {
    const bad = api.GET(versions, { params: { ...intro, query: { locale: 'en', cursor: 'nope' } } })
    await expect(bad).rejects.toMatchObject({ status: 422 })
    await bad.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.cursor).toBe(
        'Use the cursor from the previous page, or leave it out to start again.',
      )
    })
    for (const limit of ['0', '101', '']) {
      const call = api.GET(versions, { params: { ...intro, query: { locale: 'en', limit } } })
      await expect(call).rejects.toMatchObject({ status: 422 })
      await call.catch((err: unknown) => {
        expect(isApiError(err) && err.fields.limit).toBe('Ask for between 1 and 100 versions.')
      })
    }
  })

  it('pages at fifty by default', async () => {
    const id = 'docs/intro@en'
    state.versions.set(
      id,
      Array.from({ length: 120 }, (_, i) =>
        fx.versionView({ number: 120 - i, contentHash: `v${120 - i}`, content: '# Intro' }),
      ),
    )
    const page = (await api.GET(versions, { params: { ...intro, query: { locale: 'en' } } })).data!
    expect(page.items).toHaveLength(50)
    expect(page.items[0].number).toBe(120)
    expect(page.items[49].number).toBe(71)
    const next = (
      await api.GET(versions, {
        params: { ...intro, query: { locale: 'en', cursor: page.nextCursor! } },
      })
    ).data!
    expect(next.items[0].number).toBe(70)
  })
})

describe('a PUT measured against the schema in force', () => {
  const path = '/api/v1/projects/{project}/envs/{env}/documents/{key}' as const
  const hero = (locale: string) => ({ path: { ...acme, key: 'landing/hero' }, query: { locale } })
  const fieldsOf = async (call: Promise<unknown>) => {
    await expect(call).rejects.toMatchObject({ status: 422, code: 'validation_failed' })
    return call.catch((err: unknown) => (isApiError(err) ? err.fields : {}))
  }

  it('refuses the default locale on its raw body', async () => {
    const fields = await fieldsOf(
      api.PUT(path, { params: hero('en'), body: { type: 'json', content: { title: 5 } } }),
    )
    expect(fields).toEqual({ 'content.title': 'Must be a string.' })
    expect(state.documents.get('landing/hero@en')?.version).toBe(1)
  })

  it('accepts an empty translation of a page whose default locale is whole', async () => {
    const { data } = await api.PUT(path, {
      params: hero('de'),
      body: { type: 'json', content: {} },
    })
    expect(data?.version).toBe(2)
  })

  it('refuses a translation for the fields it inherits, and says so', async () => {
    // The default locale is broken in two ways nothing in the translation can
    // fix: a required field neither body has, and a field of the wrong type
    // the translation does not override.
    state.documents.get('landing/hero@en')!.content = { subtitle: 7 }
    const fields = await fieldsOf(
      api.PUT(path, { params: hero('de'), body: { type: 'json', content: {} } }),
    )
    expect(fields).toEqual({
      'content.title': 'Inherited from en: Missing `title`.',
      'content.subtitle': 'Inherited from en: Must be a string.',
    })
  })

  it('leaves the translation’s own mistakes unattributed', async () => {
    const fields = await fieldsOf(
      api.PUT(path, {
        params: hero('de'),
        body: { type: 'json', content: { title: 5, extra: true } },
      }),
    )
    expect(fields).toEqual({
      'content.title': 'Must be a string.',
      'content.extra': 'Unknown field `extra`.',
    })
  })

  it('measures a translation that overrides the broken field as fixed', async () => {
    state.documents.get('landing/hero@en')!.content = { title: 12 }
    const { data } = await api.PUT(path, {
      params: hero('de'),
      body: { type: 'json', content: { title: 'Hallo!' } },
    })
    expect(data?.version).toBe(2)
  })

  it('applies the document’s own binding before the folder’s', async () => {
    // `cta` wants `label` and refuses `title`; the folder's `hero` is the
    // other way round. Binding the document decides which one measures it.
    const fields = await fieldsOf(
      api.PUT(path, {
        params: hero('en'),
        body: { type: 'json', content: { title: 'Hello' }, schema: 'cta' },
      }),
    )
    expect(fields).toEqual({
      'content.label': 'Missing `label`.',
      'content.title': 'Unknown field `title`.',
    })
  })
})

describe('project handlers', () => {
  it('reports the caller role on every project view', async () => {
    state.role = 'editor'
    const { data: project } = await api.GET('/api/v1/projects/{project}', {
      params: { path: { project: fx.project.slug } },
    })
    expect(project?.role).toBe('editor')
    const { data: projects } = await api.GET('/api/v1/projects')
    expect(projects?.map((row) => row.role)).toEqual(['editor'])
  })

  it('refuses a default locale that is not one of the project’s, on create', async () => {
    const call = api.POST('/api/v1/projects', {
      body: { slug: 'beta', name: 'Beta', defaultLocale: 'fr', locales: ['en', 'de'] },
    })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.message).toBe('Could not create the project.')
      expect(isApiError(err) && err.fields.defaultLocale).toBe(
        'Choose one of the project locales as the default.',
      )
    })
    await expect(call).rejects.toMatchObject({ status: 422 })
    expect(state.projects.map((project) => project.slug)).toEqual(['acme'])
  })

  it('names the default locale’s own field when the default is what moved', async () => {
    const call = api.PATCH('/api/v1/projects/{project}', {
      params: { path: { project: 'acme' } },
      body: { defaultLocale: 'fr' },
    })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.message).toBe('Could not update the project.')
      expect(isApiError(err) && err.fields.defaultLocale).toBe(
        'Choose one of the project locales as the default.',
      )
    })
    await expect(call).rejects.toMatchObject({ status: 422 })
  })

  it('names the locale list when the list is what dropped the default', async () => {
    const call = api.PATCH('/api/v1/projects/{project}', {
      params: { path: { project: 'acme' } },
      body: { locales: ['de'] },
    })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.locales).toBe(
        "Keep en: it is the project's default locale. Change the default locale first.",
      )
    })
    await expect(call).rejects.toMatchObject({ status: 422 })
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
