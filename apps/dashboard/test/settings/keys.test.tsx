import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { fx, NOW, type KeyView } from '../msw/fixtures'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

/**
 * jsdom has no clipboard at all — `navigator.clipboard` is simply absent — so
 * the Copy button would throw rather than copy. This stands in for the browser
 * API, and is also how the test sees what was put on the clipboard.
 */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

describe('/settings/keys', () => {
  it('mints a delivery key and shows the secret once with the warning', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    // Scoped to the dialog: the header's environment switcher answers to the
    // same label, and the one being chosen here is the key's, not the page's.
    const dialog = screen.getByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Environment'), 'main')
    expect(screen.getByRole('checkbox', { name: 'content:read' })).toBeChecked()
    expect(screen.getByRole('checkbox', { name: 'content:read' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    expect(await screen.findByDisplayValue('qs_once')).toBeInTheDocument()
    expect(screen.getByRole('status')).toHaveTextContent(/shown once/)
    expect(screen.getByRole('button', { name: 'I have copied the secret' })).toBeInTheDocument()
  })

  // The message is about the set, not about any one box: "choose at least one"
  // has no single checkbox to hang off, so the group is what it describes.
  it('describes the scopes group with its own error', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'content:read' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    const group = screen.getByRole('group', { name: 'Scopes' })
    expect(group).toHaveAccessibleDescription('Choose at least one thing this key may do.')
    expect(group).toHaveAttribute('aria-invalid', 'true')
  })

  it('refuses a cli key with no scope, and accepts a future expiry', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.type(within(dialog).getByLabelText('Name'), 'Nightly')
    const expires = within(dialog).getByLabelText('Expires')

    // Yesterday is refused under its own field; the browser's own date tooltip
    // never gets a turn, because the form runs with native validation off.
    fireEvent.change(expires, { target: { value: '2000-01-01' } })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'content:read' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }))
    await waitFor(() =>
      expect(expires).toHaveAccessibleDescription(
        /Choose a date in the future, or leave this empty\./,
      ),
    )
    // And the scopes, at the same time: both mistakes are named, nothing sent.
    expect(within(dialog).getByRole('group', { name: 'Scopes' })).toHaveAccessibleDescription(
      'Choose at least one thing this key may do.',
    )
    expect(state.keys).toHaveLength(1)

    // Ticked and dated ahead, the key is minted, expiring at the end of that day.
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'content:read' }))
    fireEvent.change(expires, { target: { value: '2099-12-31' } })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    expect(state.keys.at(-1)).toMatchObject({
      name: 'Nightly',
      kind: 'cli',
      scopes: ['content:read'],
      expiresAt: '2099-12-31T23:59:59.999Z',
    })
  })

  it('revokes a key after confirming its name', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: /Revoke CI/ }))
    expect(screen.getByRole('dialog')).toHaveTextContent('CI')
    expect(screen.getByRole('dialog')).toHaveTextContent(fx.keyView.keyId)
    await userEvent.click(screen.getByRole('button', { name: 'Revoke key' }))
    await waitFor(() => expect(screen.getByText('Revoked')).toBeInTheDocument())
  })

  it('removes a revoked key after confirming its name, and offers nothing of the kind on a live one', async () => {
    state.keys = [
      { ...fx.keyView, id: 'k1', keyId: 'qk_live', name: 'CI' },
      { ...fx.keyView, id: 'k2', keyId: 'qk_old', name: 'Old site', revokedAt: NOW },
    ]
    await renderRoute('/p/acme/settings/keys')
    const live = await screen.findByRole('row', { name: /CI/ })
    // A live key is revoked, never removed: the row stays as evidence first.
    expect(within(live).queryByRole('button', { name: /Remove/ })).toBeNull()
    expect(within(live).getByRole('button', { name: 'Revoke CI' })).toBeInTheDocument()

    const old = screen.getByRole('row', { name: /Old site/ })
    expect(within(old).queryByRole('button', { name: /Revoke/ })).toBeNull()
    await userEvent.click(within(old).getByRole('button', { name: 'Remove Old site' }))
    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveTextContent('Old site')
    expect(dialog).toHaveTextContent('qk_old')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove key' }))

    await waitFor(() => expect(screen.queryByRole('row', { name: /Old site/ })).toBeNull())
    expect(screen.getByRole('row', { name: /CI/ })).toBeInTheDocument()
    expect(state.keys.map((key) => key.keyId)).toEqual(['qk_live'])
  })

  it('mints a cli key with the scopes that were ticked, and no environment', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Deploy')
    // A new key starts able to read and nothing else; writing is opted into.
    expect(screen.getByRole('checkbox', { name: 'content:read' })).toBeChecked()
    await userEvent.click(screen.getByRole('checkbox', { name: 'content:write' }))
    // Binding a CLI key is offered and declined by default: the environment
    // select starts on the answer somebody gets by not choosing.
    const select = within(screen.getByRole('dialog')).getByLabelText('Environment')
    expect(select).toHaveDisplayValue('Every environment')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))

    await screen.findByDisplayValue('qs_once')
    const minted = state.keys.at(-1)
    expect(minted).toMatchObject({
      name: 'Deploy',
      kind: 'cli',
      scopes: ['content:read', 'content:write'],
      env: null,
    })
  })

  it('binds a cli key to one environment when one is chosen', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'CI main')
    // Scoped to the dialog: the header's switcher answers to the same label.
    const dialog = screen.getByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Environment'), 'main')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))

    await screen.findByDisplayValue('qs_once')
    expect(state.keys.at(-1)).toMatchObject({ name: 'CI main', kind: 'cli', env: 'main' })

    // And the binding is what the list then shows, in the column that says
    // "Every environment" for a key that has none.
    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    const row = await screen.findByRole('row', { name: /CI main/ })
    // By the name the switcher gives it, not by its key.
    expect(within(row).getByText('Main')).toBeInTheDocument()
  })

  it('tells a deleted environment apart from no environment at all', async () => {
    // Both answer `env: null`, and only `envDeleted` says which is which. The
    // key list is the screen somebody reads after a leak or a deletion to work
    // out what a credential could reach, so the difference between "one
    // environment, now gone" and "all of them" is the whole answer.
    state.keys = [
      { ...fx.keyView, id: 'k1', keyId: 'qk_wide', name: 'Anywhere', revokedAt: NOW },
      {
        ...fx.keyView,
        id: 'k2',
        keyId: 'qk_gone',
        name: 'Staging site',
        env: null,
        envDeleted: true,
        revokedAt: NOW,
      },
    ]
    await renderRoute('/p/acme/settings/keys')

    const wide = await screen.findByRole('row', { name: /Anywhere/ })
    expect(within(wide).getByText('Every environment')).toBeInTheDocument()
    const gone = screen.getByRole('row', { name: /Staging site/ })
    expect(within(gone).getByText('Environment deleted')).toBeInTheDocument()
    expect(within(gone).queryByText('Every environment')).toBeNull()
  })

  it('will not let the secret go until it has been acknowledged', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')

    // No X, and Escape is ignored: the secret exists nowhere else, and a stray
    // keystroke must not be the reason somebody loses it.
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull()
    await userEvent.keyboard('{Escape}')
    expect(screen.getByDisplayValue('qs_once')).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    // And it is gone for good: opening the dialog again starts from an empty
    // form, not from the secret it showed last time.
    await userEvent.click(screen.getByRole('button', { name: 'New key' }))
    expect(await screen.findByLabelText('Name')).toHaveValue('')
    expect(screen.queryByDisplayValue('qs_once')).toBeNull()
  })

  it('keeps no copy of the secret once the dialog has been dismissed', async () => {
    const { queryClient } = await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    // A settled mutation is held for five minutes by default, response and all.
    // `gcTime: 0` is what keeps the one string the API shows once from outliving
    // the dialog that showed it.
    const held = queryClient.getMutationCache().getAll()
    expect(held).toHaveLength(0)
    expect(JSON.stringify(held)).not.toContain('qs_once')
  })

  it('copies the secret and says that it did', async () => {
    const writeText = stubClipboard()
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')

    await userEvent.click(screen.getByRole('button', { name: 'Copy secret' }))
    expect(writeText).toHaveBeenCalledWith('qs_once')
    expect(await screen.findByRole('button', { name: 'Copied secret' })).toBeInTheDocument()
  })

  it('shows the key id beside the secret, with a copy of its own', async () => {
    // Both halves are needed to authenticate, and the id is the one a person
    // is likeliest to forget they need: it is public, so it is in the table
    // afterwards, but the moment of minting is when both go into a CI secret.
    const writeText = stubClipboard()
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')

    const dialog = screen.getByRole('dialog')
    const keyId = within(dialog).getByLabelText('Key ID')
    expect(keyId).toHaveValue(state.keys.at(-1)!.keyId)
    expect(keyId).toHaveAttribute('readonly')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy key ID' }))
    expect(writeText).toHaveBeenCalledWith(state.keys.at(-1)!.keyId)
    expect(await screen.findByRole('button', { name: 'Copied key ID' })).toBeInTheDocument()
    // The secret's own button has not changed its mind about anything.
    expect(screen.getByRole('button', { name: 'Copy secret' })).toBeInTheDocument()
  })

  it('downloads the key id and the secret as two separate files', async () => {
    const blobs: Blob[] = []
    const originals = { create: URL.createObjectURL, revoke: URL.revokeObjectURL }
    URL.createObjectURL = vi.fn((blob: Blob) => {
      blobs.push(blob)
      return `blob:half-${blobs.length}`
    })
    URL.revokeObjectURL = vi.fn()
    const clicked: { href: string; download: string }[] = []
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicked.push({ href: this.getAttribute('href') ?? '', download: this.download })
    })
    try {
      await renderRoute('/p/acme/settings/keys')
      await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
      await userEvent.type(screen.getByLabelText('Name'), 'Website Prod')
      await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
      await screen.findByDisplayValue('qs_once')
      const dialog = screen.getByRole('dialog')

      await userEvent.click(within(dialog).getByRole('button', { name: 'Download key ID' }))
      await userEvent.click(within(dialog).getByRole('button', { name: 'Download secret' }))

      // One file per half, named for the key and for which half it holds, and
      // holding nothing but that half.
      expect(clicked).toEqual([
        { href: 'blob:half-1', download: 'quillet-key-website-prod-id.txt' },
        { href: 'blob:half-2', download: 'quillet-key-website-prod-secret.txt' },
      ])
      expect(await blobs[0].text()).toBe(`${state.keys.at(-1)!.keyId}\n`)
      expect(await blobs[1].text()).toBe('qs_once\n')
      expect(document.querySelector('a[download]')).toBeNull()
      await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:half-2'))
    } finally {
      URL.createObjectURL = originals.create
      URL.revokeObjectURL = originals.revoke
      vi.restoreAllMocks()
    }
  })
})

describe('the Keys page and who may see it', () => {
  it('tells a viewer which role the keys screen needs, with nothing to retry', async () => {
    state.role = 'viewer'
    await renderRoute(`/p/${fx.project.slug}/settings/keys`)
    expect(
      await screen.findByText('You need the owner role to manage API keys.'),
    ).toBeInTheDocument()
    // Not a failure: no alert, and no Try again, which is exactly what would
    // not help.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.queryByRole('button', { name: copy.tryAgain })).toBeNull()
  })

  it('says the same to an editor, who may read the members but not the keys', async () => {
    state.role = 'editor'
    await renderRoute(`/p/${fx.project.slug}/settings/keys`)
    expect(
      await screen.findByText('You need the owner role to manage API keys.'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'New key' })).toBeNull()
  })

  it('is not offered to somebody who is not an owner', async () => {
    // Signed in as the member the fixtures give the editor role, so what the
    // members list says about the caller and what the handlers enforce agree.
    state.me = { id: fx.editor.userId, email: fx.editor.email, name: fx.editor.name }
    state.role = 'editor'
    await renderRoute('/p/acme/settings/members')
    await screen.findByRole('link', { name: 'Members' })
    expect(screen.queryByRole('link', { name: 'Keys' })).toBeNull()
  })
})

describe('assets:private', () => {
  it('is offered on a delivery key, unticked, and is sent only when ticked', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.selectOptions(within(dialog).getByLabelText('Environment'), 'main')

    const optIn = screen.getByRole('checkbox', { name: /assets:private/ })
    expect(optIn).not.toBeChecked()
    // What the scope does, on the box itself: a delivery key without it still
    // reads a private file's details, and gets no link to its bytes.
    expect(optIn).toHaveAccessibleDescription(
      /Delivery signs links to private files for this key, valid for a few hours\. Without it, private files come back with their details and no link\./,
    )

    await userEvent.type(within(dialog).getByLabelText('Name'), 'Gated site')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    expect(state.keys.at(-1)).toMatchObject({ name: 'Gated site', scopes: ['content:read'] })
    await userEvent.click(screen.getByRole('button', { name: 'I have copied the secret' }))

    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    const dialog2 = screen.getByRole('dialog')
    await userEvent.selectOptions(within(dialog2).getByLabelText('Environment'), 'main')
    await userEvent.type(within(dialog2).getByLabelText('Name'), 'Gated site 2')
    await userEvent.click(screen.getByRole('checkbox', { name: /assets:private/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    expect(state.keys.at(-1)).toMatchObject({
      name: 'Gated site 2',
      scopes: ['content:read', 'assets:private'],
    })
  })

  it('is not offered on a CLI key, where it grants nothing', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    expect(screen.getByRole('radio', { name: 'CLI' })).toBeChecked()
    expect(screen.queryByRole('checkbox', { name: /assets:private/ })).not.toBeInTheDocument()
  })

  it('does not survive switching a delivery key back to CLI', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /assets:private/ }))
    await userEvent.click(screen.getByRole('radio', { name: 'CLI' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    expect(screen.getByRole('checkbox', { name: /assets:private/ })).not.toBeChecked()
  })

  // Not just the checkbox: a stale field value must not ride along in the
  // payload of a key that never offered — let alone chose — this scope.
  it('does not carry the scope into a CLI key minted right after switching back', async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.click(screen.getByRole('radio', { name: 'Delivery' }))
    await userEvent.click(screen.getByRole('checkbox', { name: /assets:private/ }))
    await userEvent.click(screen.getByRole('radio', { name: 'CLI' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Deploy 2')
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    expect(state.keys.at(-1)).toMatchObject({ name: 'Deploy 2', scopes: ['content:read'] })
  })
})

/** Every body the page sends with `method` to a keys route, in order, read off the wire. */
function recordKeyBodies(method: 'POST' | 'PATCH'): Record<string, unknown>[] {
  const bodies: Record<string, unknown>[] = []
  const record = ({ request }: { request: Request }) => {
    if (request.method !== method || !/\/keys(\/[^/]+)?$/.test(new URL(request.url).pathname)) {
      return
    }
    void request
      .clone()
      .json()
      .then((body: Record<string, unknown>) => bodies.push(body))
  }
  server.events.on('request:start', record)
  onTestFinished(() => server.events.removeListener('request:start', record))
  return bodies
}

/** A key of the listing, named and shaped by what the test is about. */
function key(overrides: Partial<KeyView>): KeyView {
  return { ...structuredClone(fx.keyView), ...overrides }
}

async function renderKeys(keys: KeyView[], { groups = [] as string[] } = {}) {
  state.keys = keys.map((one, index) => ({ ...one, id: `k${index}`, keyId: `qk_${index}` }))
  state.access = { groups: groups.map((name) => fx.accessGroup(name)), limits: [] }
  await renderRoute('/p/acme/settings/keys')
  await screen.findByRole('table', { name: 'API keys' })
}

/** Opens New key on a delivery key bound to main, named `name`. */
async function startDeliveryKey(name: string) {
  await userEvent.click(screen.getByRole('button', { name: 'New key' }))
  const dialog = screen.getByRole('dialog')
  await userEvent.type(within(dialog).getByLabelText('Name'), name)
  await userEvent.click(within(dialog).getByRole('radio', { name: 'Delivery' }))
  return dialog
}

describe('a key’s access group', () => {
  it('puts a new delivery key in the chosen group', async () => {
    const bodies = recordKeyBodies('POST')
    await renderKeys([key({ name: 'CI' })], { groups: ['web', 'backend'] })
    const dialog = await startDeliveryKey('Website')
    const select = within(dialog).getByLabelText(copy.access.keyGroupLabel)
    expect(select).toHaveDisplayValue(copy.access.noGroup)
    await userEvent.selectOptions(select, 'web')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }))

    await screen.findByDisplayValue('qs_once')
    await waitFor(() => expect(bodies.at(-1)?.group).toBe('web'))
    expect(state.keys.at(-1)).toMatchObject({ name: 'Website', group: 'web' })
  })

  it('sends no group when none is chosen', async () => {
    const bodies = recordKeyBodies('POST')
    await renderKeys([key({ name: 'CI' })], { groups: ['web'] })
    const dialog = await startDeliveryKey('Website')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }))

    await screen.findByDisplayValue('qs_once')
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).not.toHaveProperty('group')
  })

  /** The project's access read fails once, with the API's own sentence. */
  function failAccessOnce() {
    server.use(
      http.get(
        '/api/v1/projects/:project/access',
        () =>
          HttpResponse.json(
            { error: 'internal', message: 'Access could not be read.' },
            { status: 500 },
          ),
        { once: true },
      ),
    )
  }

  it('says the groups could not be read, and still mints a key in no group', async () => {
    failAccessOnce()
    const bodies = recordKeyBodies('POST')
    await renderKeys([key({ name: 'CI' })], { groups: ['web'] })
    const dialog = await startDeliveryKey('Website')

    const failure = await within(dialog).findByRole('alert')
    expect(failure).toHaveTextContent(copy.access.groupsFailed)
    expect(failure).toHaveTextContent('Access could not be read.')
    const select = within(dialog).getByLabelText(copy.access.keyGroupLabel)
    expect(
      within(select)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual([copy.access.noGroup])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }))

    await screen.findByDisplayValue('qs_once')
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).not.toHaveProperty('group')
  })

  it('reads the groups again when Try again is pressed', async () => {
    failAccessOnce()
    await renderKeys([key({ name: 'CI' })], { groups: ['web'] })
    const dialog = await startDeliveryKey('Website')

    await within(dialog).findByRole('alert')
    await userEvent.click(within(dialog).getByRole('button', { name: copy.tryAgain }))
    await waitFor(() => expect(within(dialog).queryByRole('alert')).toBeNull())
    const select = within(dialog).getByLabelText(copy.access.keyGroupLabel)
    expect(within(select).getByRole('option', { name: 'web' })).toBeInTheDocument()
  })

  it('does not offer a group for a CLI key', async () => {
    await renderKeys([key({ name: 'CI' })], { groups: ['web'] })
    await userEvent.click(screen.getByRole('button', { name: 'New key' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('radio', { name: 'CLI' })).toBeChecked()
    expect(within(dialog).queryByLabelText(copy.access.keyGroupLabel)).toBeNull()
  })

  it('does not carry a chosen group into a CLI key', async () => {
    const bodies = recordKeyBodies('POST')
    await renderKeys([key({ name: 'CI' })], { groups: ['web'] })
    const dialog = await startDeliveryKey('Deploy')
    await userEvent.selectOptions(within(dialog).getByLabelText(copy.access.keyGroupLabel), 'web')
    await userEvent.click(within(dialog).getByRole('radio', { name: 'CLI' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Create key' }))

    await screen.findByDisplayValue('qs_once')
    await waitFor(() => expect(bodies).toHaveLength(1))
    expect(bodies[0]).not.toHaveProperty('group')
  })

  it('shows each key’s group, or that it reads public content only', async () => {
    await renderKeys(
      [
        key({ name: 'Website', kind: 'delivery', env: 'main', group: 'web' }),
        key({ name: 'Backend', kind: 'delivery', env: 'main', group: null }),
      ],
      { groups: ['web'] },
    )
    const table = screen.getByRole('table', { name: 'API keys' })
    expect(within(table).getByRole('columnheader', { name: 'Access group' })).toBeInTheDocument()
    expect(within(table).getByRole('row', { name: /Website/ })).toHaveTextContent('web')
    expect(
      within(within(table).getByRole('row', { name: /Backend/ })).getByText(copy.access.publicOnly),
    ).toBeInTheDocument()
  })

  it('moves a live key to another group without minting a new one', async () => {
    const bodies = recordKeyBodies('PATCH')
    await renderKeys([key({ name: 'website', kind: 'delivery', env: 'main', group: 'web' })], {
      groups: ['web', 'backend'],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Change group for website' }))
    const dialog = screen.getByRole('dialog')
    const select = within(dialog).getByLabelText(copy.access.keyGroupLabel)
    expect(select).toHaveDisplayValue('web')
    await userEvent.selectOptions(select, 'backend')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(bodies.at(-1)).toEqual({ group: 'backend' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByText(/secret/i)).toBeNull()
    expect(screen.getByRole('row', { name: /website/ })).toHaveTextContent('backend')
  })

  it('takes a key out of its group with null', async () => {
    const bodies = recordKeyBodies('PATCH')
    await renderKeys([key({ name: 'website', kind: 'delivery', env: 'main', group: 'web' })], {
      groups: ['web'],
    })
    await userEvent.click(screen.getByRole('button', { name: 'Change group for website' }))
    const dialog = screen.getByRole('dialog')
    await userEvent.selectOptions(
      within(dialog).getByLabelText(copy.access.keyGroupLabel),
      copy.access.noGroup,
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(bodies.at(-1)).toEqual({ group: null }))
  })

  it('offers Change group only on a live delivery key', async () => {
    await renderKeys(
      [
        key({ name: 'CI', kind: 'cli' }),
        key({ name: 'Old site', kind: 'delivery', env: 'main', revokedAt: NOW }),
      ],
      { groups: ['web'] },
    )
    expect(screen.queryByRole('button', { name: /Change group/ })).toBeNull()
  })
})
