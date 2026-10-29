import { describe, expect, it } from 'vitest'
import { api } from '@/api/client'
import { isApiError } from '@/api/errors'
import { fx, NOW } from '../msw/fixtures'
import { PASSWORD } from '../msw/handlers'
import { documentId, resetFixtures, setBodies, state } from '../msw/state'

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

  it('copies every fixture deeply, so a nested write cannot reach it either', () => {
    // The rows the handlers write through are not the fixtures — and neither
    // are the arrays and objects inside them, which a spread would have shared.
    expect(state.me).not.toBe(fx.user)
    expect(state.projects[0]).not.toBe(fx.project)
    expect(state.projects[0].locales).not.toBe(fx.project.locales)
    expect(state.projects[0].settings).not.toBe(fx.project.settings)
    expect(state.environments[0]).not.toBe(fx.environments[0])
    expect(state.keys[0]).not.toBe(fx.keyView)
    expect(state.keys[0].scopes).not.toBe(fx.keyView.scopes)
    expect(state.members[0]).not.toBe(fx.member)
    expect(state.members[1]).not.toBe(fx.editor)
    expect(state.accounts[0]).not.toBe(fx.user)

    state.projects[0].locales.push('fr-FR')
    state.keys[0].scopes.length = 0
    expect(fx.project.locales).toEqual(['en-US', 'de-DE'])
    expect(fx.keyView.scopes).toEqual(['content:read', 'content:write'])
  })

  it('stamps a write with the suite’s clock, not the seeded project’s birthday', async () => {
    // `fx.project.createdAt` happens to equal `NOW`; a handler that read the
    // one when it meant the other would only show once they differ.
    const was = fx.project.createdAt
    fx.project.createdAt = '1999-12-31T00:00:00.000Z'
    try {
      const { data: project } = await api.POST('/api/v1/projects', {
        body: { slug: 'beta', name: 'Beta', defaultLocale: 'en-US', locales: ['en-US'] },
      })
      expect(project?.createdAt).toBe(NOW)
      const { data: document } = await api.PUT(
        '/api/v1/projects/{project}/envs/{env}/documents/{key}',
        {
          params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en-US' } },
          body: { type: 'md', content: '# Later' },
        },
      )
      expect(document?.updatedAt).toBe(NOW)
    } finally {
      fx.project.createdAt = was
    }
  })

  it('starts again from the seed', async () => {
    const { data } = await api.GET('/api/v1/auth/me')
    // The seeded person, and how the dashboard is always signed in.
    expect(data).toEqual({ kind: 'user', ...fx.user, via: 'session', hasPassword: true })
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
      params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en-US' } },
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
      params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en-US' } },
      body: { type: 'md', content: '# Intro, revised', message: 'Tidy up' },
    })
    expect(data?.version).toBe(3)
    const { data: versions } = await api.GET(
      '/api/v1/projects/{project}/envs/{env}/versions/{key}',
      { params: { path: { ...acme, key: 'docs/intro' }, query: { locale: 'en-US' } } },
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
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
      body: ['not', 'an', 'object'] as never,
    })
    await expect(put).rejects.toMatchObject({ status: 422, code: 'validation_failed' })
    await put.catch((err: unknown) => {
      expect(isApiError(err) && err.fields).toEqual({
        _form: 'Invalid input: expected object, received array',
      })
    })
    expect(state.documents.get('landing/hero@en-US')?.version).toBe(1)
  })

  describe('with an If-Match', () => {
    const hero = { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } }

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
      expect(state.documents.get('landing/hero@en-US')?.content).toEqual({ title: 'Hello' })
    })

    it('saves when the If-Match names the head, quoted either way', async () => {
      const head = state.documents.get('landing/hero@en-US')!.contentHash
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
      expect(state.documents.has('landing/new@en-US')).toBe(false)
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
      expect(state.documents.get('landing/hero@en-US')?.version).toBe(1)
    })
  })

  it('lists a prefix in one locale, without the bodies', async () => {
    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'landing/', locale: 'en-US' } },
    })
    expect(data?.items.map((item) => item.key)).toEqual(['landing/hero', 'landing/spring'])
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
    await put('zeta/last', 'en-US', -5)
    await put('alpha/first', 'en-US', 9)
    await put('alpha/first', 'de-DE', 7)

    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'alpha/' } },
    })
    expect(data?.items.map((item) => `${item.key}@${item.locale}`)).toEqual([
      'alpha/first@de-DE',
      'alpha/first@en-US',
    ])

    const { data: all } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { locale: 'en-US' } },
    })
    // The schemas are documents like any other and are listed like any other;
    // only a folder's `_index` is kept out — the *segment*, so a key with the
    // word inside it is still content.
    expect(all?.items.map((item) => item.key)).toEqual([
      '_schemas/cta',
      '_schemas/hero',
      '_schemas/page',
      '_schemas/settings',
      'alpha/first',
      'docs/intro',
      'landing/hero',
      'landing/spring',
      'notes/old_index',
      'notes/re_indexing',
      'zeta/last',
    ])
  })

  it('pages at a hundred by default, and the cursor carries the locale', async () => {
    // A hundred and twenty keys in one locale and one of them in a second, so
    // the page boundary can fall *between* the locales of a key: a cursor that
    // remembered only the key would skip the far side of it.
    state.documents.clear()
    for (let i = 0; i < 120; i++) {
      const key = `bulk/${String(i).padStart(3, '0')}`
      state.documents.set(
        documentId(key, 'en-US'),
        fx.documentView({ key, type: 'text', content: key }),
      )
    }
    state.documents.set(
      documentId('bulk/099', 'fr-FR'),
      fx.documentView({ key: 'bulk/099', locale: 'fr-FR', type: 'text', content: 'fr-FR' }),
    )

    const first = (
      await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
        params: { path: acme, query: { prefix: 'bulk/' } },
      })
    ).data!
    expect(first.items).toHaveLength(100)
    expect(first.items.at(-1)).toMatchObject({ key: 'bulk/099', locale: 'en-US' })
    expect(first.nextCursor).not.toBeNull()

    const second = (
      await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
        params: { path: acme, query: { prefix: 'bulk/', cursor: first.nextCursor! } },
      })
    ).data!
    expect(second.items[0]).toMatchObject({ key: 'bulk/099', locale: 'fr-FR' })
    expect(second.items).toHaveLength(21)
    // The last page says so, rather than handing out a cursor to an empty one.
    expect(second.nextCursor).toBeNull()

    // And the cursor is the API's own spelling: the pair, as JSON, base64url.
    expect(JSON.parse(atob(first.nextCursor!.replace(/-/g, '+').replace(/_/g, '/')))).toEqual([
      'bulk/099',
      'en-US',
    ])
  })

  it('honours a smaller limit, and refuses a cursor or a limit it never issued', async () => {
    const one = (
      await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
        params: { path: acme, query: { locale: 'en-US', limit: '1' } },
      })
    ).data!
    expect(one.items.map((item) => item.key)).toEqual(['_schemas/cta'])
    expect(one.nextCursor).not.toBeNull()

    const bad = api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { cursor: 'nope' } },
    })
    await expect(bad).rejects.toMatchObject({
      status: 422,
      message: 'Could not list the documents.',
    })
    await bad.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.cursor).toBe(
        'Use the cursor from the previous page, or leave it out to start again.',
      )
    })
    for (const limit of ['0', '501', 'ten']) {
      const call = api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
        params: { path: acme, query: { limit } },
      })
      await expect(call).rejects.toMatchObject({ status: 422 })
      await call.catch((err: unknown) => {
        expect(isApiError(err) && err.fields.limit).toBe('Ask for between 1 and 500 documents.')
      })
    }

    // Present and empty is the default page, as the API's coercion has it —
    // not a refusal. And the spellings `Number()` accepts are accepted too.
    const empty = (
      await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
        params: { path: acme, query: { locale: 'en-US', limit: '' } },
      })
    ).data!
    expect(empty.items).toHaveLength(9)
    expect(empty.nextCursor).toBeNull()
    for (const limit of ['+1', '1.0', '1e0', ' 1']) {
      const spelled = (
        await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
          params: { path: acme, query: { locale: 'en-US', limit } },
        })
      ).data!
      expect(spelled.items.map((item) => item.key)).toEqual(['_schemas/cta'])
    }
  })

  it('lists in byte order, as the index the API pages does', async () => {
    // `-` is 0x2D and `_` is 0x5F, so the index puts `a-b` first; a dictionary
    // collation puts `a_b` first — and a cursor minted in one order would skip
    // rows in the other.
    for (const key of ['sort/a_b', 'sort/a-b', 'sort/a.b', 'sort/a1']) {
      await api.PUT(path, {
        params: { path: { ...acme, key }, query: { locale: 'en-US' } },
        body: { type: 'text', content: key },
      })
    }
    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'sort/' } },
    })
    expect(data?.items.map((item) => item.key)).toEqual([
      'sort/a-b',
      'sort/a.b',
      'sort/a1',
      'sort/a_b',
    ])
  })

  it('reads the key by position, whatever else in the path says `documents`', async () => {
    // Inside the key: the first `/documents/` is the route's own, the second
    // is the key's. Searched from the end, the key would be `intro`.
    await api.PUT(path, {
      params: { path: { ...acme, key: 'docs/documents/intro' }, query: { locale: 'en-US' } },
      body: { type: 'md', content: '# Nested' },
    })
    expect(state.documents.get('docs/documents/intro@en-US')?.content).toBe('# Nested')
    const { data } = await api.GET(path, {
      params: { path: { ...acme, key: 'docs/documents/intro' }, query: { locale: 'en-US' } },
    })
    expect(data?.content).toBe('# Nested')

    // Before the key: a project called `documents` puts the word ahead of the
    // route's own. Searched from the start, the key would be
    // `envs/main/documents/docs/intro`.
    state.projects.push({ ...structuredClone(fx.project), id: 'p2', slug: 'documents' })
    await api.PUT(path, {
      params: { path: { project: 'documents', env: 'main', key: 'docs/intro' } },
      body: { type: 'md', content: '# In the documents project' },
    })
    expect(state.documents.get('docs/intro@en-US')?.content).toBe('# In the documents project')
  })

  it('keeps a folder’s `_index` out of the listing but readable on its own', async () => {
    await api.PUT(path, {
      params: { path: { ...acme, key: 'docs/_index' }, query: { locale: 'en-US' } },
      body: { type: 'json', content: { searchable: false } },
    })

    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/documents', {
      params: { path: acme, query: { prefix: 'docs/' } },
    })
    expect(data?.items.map((item) => item.key)).toEqual(['docs/intro'])

    const { data: index } = await api.GET(path, {
      params: { path: { ...acme, key: 'docs/_index' }, query: { locale: 'en-US' } },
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
      await api.GET(versions, { params: { ...intro, query: { locale: 'en-US', limit: '1' } } })
    ).data!
    expect(first.items.map((item) => item.number)).toEqual([2])
    expect(first.items[0]).not.toHaveProperty('content')
    expect(first.nextCursor).not.toBeNull()

    const second = (
      await api.GET(versions, {
        params: { ...intro, query: { locale: 'en-US', limit: '1', cursor: first.nextCursor! } },
      })
    ).data!
    expect(second.items.map((item) => item.number)).toEqual([1])
    // The last page says so, rather than handing out a cursor to an empty one.
    expect(second.nextCursor).toBeNull()
  })

  it('includes the bodies with bodies=1', async () => {
    const { data } = await api.GET(versions, {
      params: { ...intro, query: { locale: 'en-US', bodies: '1' } },
    })
    expect(data?.items.map((item) => item.content)).toEqual(['# Intro', '# Intro'])
  })

  it('refuses a cursor it did not hand out, and a limit outside 1..100', async () => {
    const bad = api.GET(versions, {
      params: { ...intro, query: { locale: 'en-US', cursor: 'nope' } },
    })
    await expect(bad).rejects.toMatchObject({ status: 422 })
    await bad.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.cursor).toBe(
        'Use the cursor from the previous page, or leave it out to start again.',
      )
    })
    for (const limit of ['0', '101', 'ten']) {
      const call = api.GET(versions, { params: { ...intro, query: { locale: 'en-US', limit } } })
      await expect(call).rejects.toMatchObject({ status: 422 })
      await call.catch((err: unknown) => {
        expect(isApiError(err) && err.fields.limit).toBe('Ask for between 1 and 100 versions.')
      })
    }
    // Present and empty is the default page, as the API's coercion has it.
    const empty = (
      await api.GET(versions, { params: { ...intro, query: { locale: 'en-US', limit: '' } } })
    ).data!
    expect(empty.items.map((item) => item.number)).toEqual([2, 1])
  })

  it('pages at fifty by default', async () => {
    const id = 'docs/intro@en-US'
    state.versions.set(
      id,
      Array.from({ length: 120 }, (_, i) =>
        fx.versionView({ number: 120 - i, contentHash: `v${120 - i}`, content: '# Intro' }),
      ),
    )
    const page = (await api.GET(versions, { params: { ...intro, query: { locale: 'en-US' } } }))
      .data!
    expect(page.items).toHaveLength(50)
    expect(page.items[0].number).toBe(120)
    expect(page.items[49].number).toBe(71)
    const next = (
      await api.GET(versions, {
        params: { ...intro, query: { locale: 'en-US', cursor: page.nextCursor! } },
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
      api.PUT(path, { params: hero('en-US'), body: { type: 'json', content: { title: 5 } } }),
    )
    expect(fields).toEqual({ 'content.title': 'Must be a string.' })
    expect(state.documents.get('landing/hero@en-US')?.version).toBe(1)
  })

  it('accepts an empty translation of a page whose default locale is whole', async () => {
    const { data } = await api.PUT(path, {
      params: hero('de-DE'),
      body: { type: 'json', content: {} },
    })
    expect(data?.version).toBe(2)
  })

  it('refuses a translation for the fields it inherits, and says so', async () => {
    // The default locale is broken in two ways nothing in the translation can
    // fix: a required field neither body has, and a field of the wrong type
    // the translation does not override.
    state.documents.get('landing/hero@en-US')!.content = { subtitle: 7 }
    const fields = await fieldsOf(
      api.PUT(path, { params: hero('de-DE'), body: { type: 'json', content: {} } }),
    )
    expect(fields).toEqual({
      'content.title': 'Inherited from en-US: Missing `title`.',
      'content.subtitle': 'Inherited from en-US: Must be a string.',
    })
  })

  it('leaves the translation’s own mistakes unattributed', async () => {
    const fields = await fieldsOf(
      api.PUT(path, {
        params: hero('de-DE'),
        body: { type: 'json', content: { title: 5, extra: true } },
      }),
    )
    expect(fields).toEqual({
      'content.title': 'Must be a string.',
      'content.extra': 'Unknown field `extra`.',
    })
  })

  it('measures a translation that overrides the broken field as fixed', async () => {
    state.documents.get('landing/hero@en-US')!.content = { title: 12 }
    const { data } = await api.PUT(path, {
      params: hero('de-DE'),
      body: { type: 'json', content: { title: 'Hallo!' } },
    })
    expect(data?.version).toBe(2)
  })

  it('applies the document’s own binding before the folder’s', async () => {
    // `cta` wants `label` and refuses `title`; the folder's `hero` is the
    // other way round. Binding the document decides which one measures it.
    const fields = await fieldsOf(
      api.PUT(path, {
        params: hero('en-US'),
        body: { type: 'json', content: { title: 'Hello' }, schema: 'cta' },
      }),
    )
    expect(fields).toEqual({
      'content.label': 'Missing `label`.',
      'content.title': 'Unknown field `title`.',
    })
  })
})

/**
 * A schema binds a *key* rather than one locale (spec §8.5), which is the third
 * of the four answers `schemaSource` can give and the one nothing here used to
 * reach: a translation that names no schema of its own is bound — and validated
 * — by the default locale's row, and only where no row for the key names one
 * does the folder's `defaultSchema` get a say.
 */
describe('a binding the default locale’s row supplies', () => {
  const path = '/api/v1/projects/{project}/envs/{env}/documents/{key}' as const
  const at = (locale: string) => ({ path: { ...acme, key: 'landing/hero' }, query: { locale } })

  /** Binds the key by writing the row a binding is read from, as a person would. */
  const bindTheKey = () =>
    api.PUT(path, {
      params: at('en-US'),
      body: { type: 'json', content: { label: 'Buy' }, schema: 'cta' },
    })

  it('reports the key’s binding on a translation that names none of its own', async () => {
    await bindTheKey()
    const { data } = await api.GET(path, { params: at('de-DE') })
    // `landing/` defaults to `hero`; the row says `cta`, and the row is nearer.
    expect(data).toMatchObject({ schema: null, effectiveSchema: 'cta', schemaSource: 'key' })
  })

  it('still reads as the row’s own on the default locale', async () => {
    await bindTheKey()
    const { data } = await api.GET(path, { params: at('en-US') })
    expect(data).toMatchObject({ effectiveSchema: 'cta', schemaSource: 'document' })
  })

  it('lets a translation’s own schema win over the key’s', async () => {
    await bindTheKey()
    // Arranged on the row rather than written through the API: `cta` and `hero`
    // close themselves over disjoint properties, so no one body could be saved
    // under both, and what is under test is the order the two are read in.
    state.documents.get('landing/hero@de-DE')!.schema = 'hero'
    const { data } = await api.GET(path, { params: at('de-DE') })
    expect(data).toMatchObject({ effectiveSchema: 'hero', schemaSource: 'document' })
  })

  it('falls back to the folder where no row for the key names one', async () => {
    const { data } = await api.GET(path, { params: at('de-DE') })
    expect(data).toMatchObject({ effectiveSchema: 'hero', schemaSource: 'folder' })
  })

  it('measures a translation against the component its key is bound to', async () => {
    await bindTheKey()
    // `cta` wants `label` and closes itself; the folder's `hero` wants `title`.
    // The key's binding is what the translation is measured against.
    await expect(
      api.PUT(path, { params: at('de-DE'), body: { type: 'json', content: { title: 'Hallo' } } }),
    ).rejects.toMatchObject({
      status: 422,
      fields: { 'content.title': 'Unknown field `title`.' },
    })
  })

  it('keeps the key bound when the default locale’s row is deleted', async () => {
    await bindTheKey()
    await api.DELETE(path, { params: at('en-US') })
    const { data } = await api.GET(path, { params: at('de-DE') })
    // Deleting the row a binding is read from does not unbind the key: the
    // translation was written under `cta` and is still measured against it.
    expect(data).toMatchObject({ effectiveSchema: 'cta', schemaSource: 'key' })
  })
})

/**
 * The component rules of §4.2, §5, §6.6, §8.2, §8.4 and §8.5, as the double
 * answers them — so a screen below is tested against the API's own sentences
 * rather than against a double that says yes to everything.
 */
describe('the component contract', () => {
  const path = '/api/v1/projects/{project}/envs/{env}/documents/{key}' as const
  const at = (key: string, locale = 'en-US') => ({ path: { ...acme, key }, query: { locale } })
  const fieldsOf = async (call: Promise<unknown>): Promise<Record<string, string>> => {
    await expect(call).rejects.toMatchObject({ status: 422, code: 'validation_failed' })
    return call.then(
      () => ({}),
      (err: unknown) => (isApiError(err) ? err.fields : {}),
    )
  }
  const spring = (content: Record<string, unknown>, locale = 'en-US') =>
    api.PUT(path, { params: at('landing/spring', locale), body: { type: 'json', content } })

  describe('a block list', () => {
    it('takes a block that says which component it is', async () => {
      const { data } = await spring({
        title: 'Spring sale',
        sections: [{ _component: 'hero', title: 'Hi' }],
      })
      expect(data?.version).toBe(2)
      // Stored as it was sent: the discriminant is the body's, and the
      // compiled copy is where the API adds one.
      expect(data?.content).toEqual({
        title: 'Spring sale',
        sections: [{ _component: 'hero', title: 'Hi' }],
      })
    })

    it('refuses a block naming a component the list does not allow', async () => {
      const fields = await fieldsOf(
        spring({ title: 'Spring sale', sections: [{ _component: 'nope', title: 'Hi' }] }),
      )
      expect(fields['content.sections.0']).toBe(
        'Must be one of: hero, cta — say which with `_component`.',
      )
    })

    it('measures a named block against that component’s own rules', async () => {
      const fields = await fieldsOf(
        spring({ title: 'Spring sale', sections: [{ _component: 'cta', title: 'Hi' }] }),
      )
      // `cta` wants `label` and closes itself against `title`.
      expect(fields).toEqual({
        'content.sections.0.label': 'Missing `label`.',
        'content.sections.0.title': 'Unknown field `title`.',
      })
    })

    it('takes a block with no _component where exactly one component fits it', async () => {
      const { data } = await spring({ title: 'Spring sale', sections: [{ title: 'Hi' }] })
      expect(data?.version).toBe(2)
    })

    it('refuses one that fits none of them, at its own index', async () => {
      const fields = await fieldsOf(spring({ title: 'Spring sale', sections: [{}, {}] }))
      expect(fields['content.sections.0']).toBe(
        'Must be one of: hero, cta — say which with `_component`.',
      )
      expect(fields['content.sections.1']).toBeDefined()
    })
  })

  describe('rich text', () => {
    it('sanitises on save and echoes what it stored', async () => {
      const { data } = await spring({
        title: 'Spring sale',
        body: '<p onclick="x()">Hi<script>evil()</script></p>',
      })
      expect((data?.content as { body: string }).body).toBe('<p>Hi</p>')
    })

    it('keeps a link’s href and title, and drops a scheme that is not allowed', async () => {
      const { data } = await spring({
        title: 'Spring sale',
        body:
          '<p><a href="https://example.com" title="Home" target="_blank">Home</a>' +
          '<a href="javascript:alert(1)">Bad</a></p>',
      })
      expect((data?.content as { body: string }).body).toBe(
        '<p><a href="https://example.com" title="Home">Home</a><a>Bad</a></p>',
      )
    })

    it('is idempotent, so a pull after a push converges', async () => {
      const once = (
        await spring({ title: 'Spring sale', body: '<div><b>Hi</b><p>There</p></div>' })
      ).data as { content: { body: string } }
      const twice = (await spring({ title: 'Spring sale', body: once.content.body })).data as {
        content: { body: string }
      }
      expect(twice.content.body).toBe(once.content.body)
    })

    it('stores the sanitised body, so the hash is of what is served', async () => {
      await spring({ title: 'Spring sale', body: '<p onclick="x()">Hi</p>' })
      const { data } = await api.GET(path, { params: at('landing/spring') })
      expect((data?.content as { body: string }).body).toBe('<p>Hi</p>')
    })
  })

  describe('a field shared across locales', () => {
    it('refuses one in a translation, at its own path', async () => {
      const fields = await fieldsOf(spring({ sku: 'A1' }, 'de-DE'))
      expect(fields['content.sku']).toBe('This field is shared across locales; edit it in `en-US`.')
    })

    it('takes the same field in the default locale, which is where it lives', async () => {
      const { data } = await spring({ title: 'Spring sale', sku: 'A1' })
      expect(data?.version).toBe(2)
    })
  })

  describe('a link', () => {
    it('refuses one with neither href nor ref', async () => {
      const fields = await fieldsOf(spring({ title: 'Spring sale', link: { label: 'x' } }))
      expect(fields['content.link']).toBe('A link needs either `href` or `ref`.')
    })

    it('refuses one with both', async () => {
      const fields = await fieldsOf(
        spring({ title: 'Spring sale', link: { href: 'https://x.test', ref: 'landing/hero' } }),
      )
      expect(fields['content.link']).toBe('A link needs either `href` or `ref`.')
    })

    it('refuses a scheme delivery would not serve', async () => {
      const fields = await fieldsOf(
        spring({ title: 'Spring sale', link: { href: 'ftp://example.test' } }),
      )
      expect(fields['content.link']).toBe('Use an http, https, mailto or tel address.')
    })

    it('takes either of the two shapes', async () => {
      expect(
        (await spring({ title: 'Spring sale', link: { href: 'mailto:a@b.test' } })).data,
      ).toBeDefined()
      expect(
        (await spring({ title: 'Spring sale', link: { ref: 'landing/hero' } })).data,
      ).toBeDefined()
    })
  })

  describe('a singleton', () => {
    it('binds its reserved key, whatever the folder says', async () => {
      const { data } = await api.PUT(path, {
        params: at('_singletons/settings'),
        body: { type: 'json', content: { siteName: 'Acme' } },
      })
      expect(data).toMatchObject({ effectiveSchema: 'settings', schemaSource: 'singleton' })
    })

    it('refuses a schema on that key, because the key is the binding', async () => {
      const fields = await fieldsOf(
        api.PUT(path, {
          params: at('_singletons/settings'),
          body: { type: 'json', content: { siteName: 'Acme' }, schema: 'settings' },
        }),
      )
      expect(fields.schema).toBe('A singleton is bound to its component.')
    })

    it('refuses a reserved key naming no singleton component', async () => {
      const fields = await fieldsOf(
        api.PUT(path, {
          params: at('_singletons/hero'),
          body: { type: 'json', content: { title: 'Hi' } },
        }),
      )
      expect(fields.key).toBe('`_singletons/hero` needs a singleton component called `hero`.')
    })

    it('refuses a second instance bound by its own row, under schema', async () => {
      const fields = await fieldsOf(
        api.PUT(path, {
          params: at('site/settings'),
          body: { type: 'json', content: { siteName: 'Acme' }, schema: 'settings' },
        }),
      )
      expect(fields.schema).toBe(
        '`settings` is a singleton; its one instance is `_singletons/settings`.',
      )
    })

    it('puts the same sentence on content where a folder supplied the binding', async () => {
      // No `schema` in the request to point at, so the message lands on the
      // body it would have measured.
      state.folderDefaults.set('brand/', 'settings')
      const fields = await fieldsOf(
        api.PUT(path, {
          params: at('brand/anything'),
          body: { type: 'json', content: { siteName: 'Acme' } },
        }),
      )
      expect(fields.content).toBe(
        '`settings` is a singleton; its one instance is `_singletons/settings`.',
      )
    })
  })

  describe('deleting a component', () => {
    const del = (name: string) => api.DELETE(path, { params: at(`_schemas/${name}`) })

    it('refuses while a document is bound to it, and names the rows', async () => {
      await expect(del('page')).rejects.toMatchObject({
        status: 409,
        code: 'in_use',
        message: 'This component is in use.',
        usedBy: [
          { key: 'landing/spring', locale: 'de-DE' },
          { key: 'landing/spring', locale: 'en-US' },
        ],
      })
    })

    it('refuses while another component embeds it', async () => {
      // `page`'s block list names `cta`; nothing is an instance of it.
      await expect(del('cta')).rejects.toMatchObject({
        status: 409,
        usedBy: [{ key: '_schemas/page', locale: 'en-US' }],
      })
    })

    it('counts an instance and an embedding in one list', async () => {
      await expect(del('hero')).rejects.toMatchObject({
        status: 409,
        usedBy: [
          { key: '_schemas/page', locale: 'en-US' },
          { key: 'landing/hero', locale: 'de-DE' },
          { key: 'landing/hero', locale: 'en-US' },
        ],
      })
    })

    it('lets a component nothing is bound to go', async () => {
      const { response } = await del('settings')
      expect(response.status).toBe(204)
    })
  })

  describe('the label an instance carries', () => {
    it('comes from the component’s preview field, on every save', async () => {
      const { data } = await spring({ title: 'Summer sale' })
      expect(data?.preview).toBe('Summer sale')
    })

    it('is null where the body has nothing at that field', async () => {
      const { data } = await api.PUT(path, {
        params: at('landing/hero'),
        body: { type: 'json', content: { title: 'Hello' } },
      })
      // `hero` names no preview field.
      expect(data?.preview).toBeNull()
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
      body: { slug: 'beta', name: 'Beta', defaultLocale: 'fr-FR', locales: ['en-US', 'de-DE'] },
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
      body: { defaultLocale: 'fr-FR' },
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
      body: { locales: ['de-DE'] },
    })
    await call.catch((err: unknown) => {
      expect(isApiError(err) && err.fields.locales).toBe(
        "Keep en-US: it is the project's default locale. Change the default locale first.",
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
        body: { documents: [{ key: 'landing/hero', locale: 'en-US' }] },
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

describe('the publish impact handler', () => {
  it('lists live referrers, fallback locales and unpublished targets', async () => {
    // `docs/intro` is the one seeded row that is live. Point it here — and give
    // it a json body, which is the only kind a reference can live in. Its live
    // version too: the summary is about what readers are served.
    setBodies('docs/intro', 'en-US', { hero: { $ref: 'landing/hero' } })
    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/publish-impact/{key}', {
      params: { path: { ...acme, key: 'landing/hero' }, query: { locale: 'en-US' } },
    })
    expect(data?.status).toBe('published')
    expect(data?.affects).toEqual([{ key: 'docs/intro', locale: 'en-US' }])
    // `landing/hero` has a de-DE row, and it is not live either.
    expect(data?.fallbackLocales).toEqual(['de-DE'])
    expect(data?.problems).toEqual({})
  })

  it('names a referenced draft as the reason a publish would be refused', async () => {
    // `landing/spring` points at `landing/hero`, which nobody has published.
    const spring = state.documents.get(documentId('landing/spring', 'en-US'))!
    state.documents.set(
      documentId('landing/spring', 'en-US'),
      fx.documentView({ ...spring, content: { title: 'Spring', hero: { $ref: 'landing/hero' } } }),
    )
    const { data } = await api.GET('/api/v1/projects/{project}/envs/{env}/publish-impact/{key}', {
      params: { path: { ...acme, key: 'landing/spring' } },
    })
    expect(data?.problems).toEqual({ 'content.hero': 'Publish "landing/hero" first.' })
  })
})

describe('the translations handler', () => {
  const path = '/api/v1/projects/{project}/envs/{env}/translations/{key}'

  it('measures each locale of a key on its draft', async () => {
    const { data } = await api.GET(path, { params: { path: { ...acme, key: 'landing/hero' } } })
    expect(data?.defaultLocale).toBe('en-US')
    expect(data?.locales.map((row) => [row.locale, row.state])).toEqual([
      ['en-US', 'source'],
      ['de-DE', 'translated'],
    ])
  })

  it('lists what a partial translation inherits, leaving shared fields out', async () => {
    const page = state.documents.get(documentId('_schemas/page', 'en-US'))!
    state.documents.set(
      documentId('_schemas/page', 'en-US'),
      fx.documentView({
        ...page,
        content: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            sku: { type: 'string', 'x-quillet': { translatable: false } },
            body: { type: 'string' },
          },
          additionalProperties: false,
        },
      }),
    )
    const en = state.documents.get(documentId('landing/spring', 'en-US'))!
    state.documents.set(
      documentId('landing/spring', 'en-US'),
      fx.documentView({ ...en, content: { title: 'Spring', sku: 'A1', body: 'Hello' } }),
    )
    const de = state.documents.get(documentId('landing/spring', 'de-DE'))!
    state.documents.set(
      documentId('landing/spring', 'de-DE'),
      fx.documentView({ ...de, content: { title: 'Frühling' } }),
    )
    const { data } = await api.GET(path, { params: { path: { ...acme, key: 'landing/spring' } } })
    expect(data?.locales[1]).toMatchObject({
      locale: 'de-DE',
      state: 'partial',
      fallbacks: ['body'],
    })
  })

  it('answers 404 for a key nothing holds', async () => {
    await expect(
      api.GET(path, { params: { path: { ...acme, key: 'landing/nowhere' } } }),
    ).rejects.toMatchObject({ status: 404, code: 'not_found', message: 'No such document.' })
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
