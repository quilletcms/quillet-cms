import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { documentId, state } from '../msw/state'
import { FAILED, LOADING } from '@/components/settings/locale-picker'
import { copy } from '@/lib/copy'

/** The chip list, which is the value of the Locales field as a person sees it. */
const chips = () => screen.getByRole('list', { name: 'Chosen locales' })

/** Chooses a locale from the catalogue by typing and clicking the match. */
async function pick(tag: string, typed: string) {
  const box = await screen.findByRole('combobox', { name: 'Locales' })
  await userEvent.type(box, typed)
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`· ${tag}$`) }))
}

describe('/settings (the project itself)', () => {
  // The role rides on the project, and a session's role is never `null` — so
  // a project that answers with none has broken the contract. That has to be
  // visible: a skeleton that never resolves is indistinguishable from a slow
  // request, and has no way out.
  it('says so when the project names no role, rather than loading for ever', async () => {
    server.use(
      http.get('/api/v1/projects/:project', () => HttpResponse.json({ ...fx.project, role: null })),
    )
    await renderRoute('/p/acme/settings')

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not work out your role on this project.',
    )
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading the project settings' })).toBeNull()
  })

  it('saves a name change and the shell says so straight away', async () => {
    await renderRoute('/p/acme/settings')
    const name = await screen.findByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Acme Corp')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].name).toBe('Acme Corp')
    // The header reads the project from the shell's loader, so a rename that
    // only reached the query cache would leave the old name on screen.
    const header = screen.getByRole('banner')
    await waitFor(() =>
      expect(within(header).getByRole('button', { name: 'Acme Corp' })).toBeInTheDocument(),
    )
  })

  // Settings rows with one save bar (dashboard redesign §5.7): a button that
  // could be pressed with nothing changed would save nothing and say "Saved.".
  it('holds Save changes until something changes, and says so beside it', async () => {
    await renderRoute('/p/acme/settings')
    const save = await screen.findByRole('button', { name: 'Save changes' })
    expect(save).toBeDisabled()
    expect(screen.getByText('No unsaved changes.')).toBeInTheDocument()

    const name = screen.getByLabelText('Name')
    await userEvent.type(name, ' Corp')
    expect(save).toBeEnabled()
    expect(screen.queryByText('No unsaved changes.')).toBeNull()
    expect(screen.getByText('Unsaved changes.')).toBeInTheDocument()

    // Typed back to what it was is nothing to save.
    await userEvent.clear(name)
    await userEvent.type(name, 'Acme')
    expect(save).toBeDisabled()

    await userEvent.type(name, ' Corp')
    await userEvent.click(save)
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    // Saved is clean again.
    await waitFor(() => expect(save).toBeDisabled())
    expect(screen.getByText('No unsaved changes.')).toBeInTheDocument()
  })

  it('renames the slug, and moves to the new address', async () => {
    const { router } = await renderRoute('/p/acme/settings')
    const slug = await screen.findByLabelText('Slug')
    expect(slug).toHaveValue('acme')
    expect(slug).toHaveAccessibleDescription(copy.slugHelp)

    await userEvent.clear(slug)
    await userEvent.type(slug, 'acme-corp')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme-corp/settings'))
    expect(state.projects[0]).toMatchObject({ slug: 'acme-corp', previousSlugs: ['acme'] })
    // The old one is listed, because it still answers until somebody removes it.
    const old = await screen.findByRole('list', { name: 'Old slugs' })
    expect(within(old).getByText('acme')).toBeInTheDocument()
  })

  it('refuses a slug that is not lowercase-and-hyphens, under Slug', async () => {
    await renderRoute('/p/acme/settings')
    const slug = await screen.findByLabelText('Slug')
    await userEvent.clear(slug)
    await userEvent.type(slug, 'Acme Corp')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(slug).toHaveAccessibleDescription(
        expect.stringContaining(
          'Use lowercase letters, numbers and hyphens, starting with a letter or number.',
        ),
      ),
    )
    expect(state.projects[0].slug).toBe('acme')
  })

  it('says a taken slug under Slug', async () => {
    state.projects.push({ ...state.projects[0], id: 'p2', slug: 'taken', previousSlugs: [] })
    await renderRoute('/p/acme/settings')
    const slug = await screen.findByLabelText('Slug')
    await userEvent.clear(slug)
    await userEvent.type(slug, 'taken')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(slug).toHaveAccessibleDescription(
        expect.stringContaining('That slug is already taken.'),
      ),
    )
  })

  it('deletes the project once its name is typed, and goes back to the projects', async () => {
    const { router } = await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Delete project…' }))

    const dialog = await screen.findByRole('dialog', { name: 'Delete this project?' })
    expect(dialog).toHaveTextContent(copy.deleteProject)
    const confirm = within(dialog).getByRole('button', { name: 'Delete project' })
    expect(confirm).toBeDisabled()

    // The name, exactly as the header shows it: the slug is not the name.
    const typed = within(dialog).getByLabelText('Type Acme to confirm')
    await userEvent.type(typed, 'acme')
    expect(confirm).toBeDisabled()
    await userEvent.clear(typed)
    await userEvent.type(typed, 'Acm')
    expect(confirm).toBeDisabled()
    await userEvent.type(typed, 'e')
    expect(confirm).toBeEnabled()
    await userEvent.click(confirm)

    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    expect(state.projects.map((project) => project.slug)).not.toContain('acme')
  })

  it('lists no old slugs while the project has none', async () => {
    await renderRoute('/p/acme/settings')
    await screen.findByLabelText('Slug')
    expect(screen.queryByRole('list', { name: 'Old slugs' })).toBeNull()
  })

  it('removes an old slug once the removal is confirmed', async () => {
    state.projects[0] = { ...state.projects[0], previousSlugs: ['old-acme'] }
    await renderRoute('/p/acme/settings')
    const old = await screen.findByRole('list', { name: 'Old slugs' })
    await userEvent.click(within(old).getByRole('button', { name: 'Remove old-acme' }))

    const dialog = await screen.findByRole('dialog', { name: 'Remove the old slug?' })
    expect(dialog).toHaveTextContent(copy.removeOldSlug)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Remove old slug' }))

    await waitFor(() => expect(screen.queryByRole('list', { name: 'Old slugs' })).toBeNull())
    expect(state.projects[0].previousSlugs).toEqual([])
  })

  it('names the page, and groups the form into General and Locales', async () => {
    await renderRoute('/p/acme/settings')
    expect(await screen.findByRole('heading', { level: 1, name: 'Project' })).toBeInTheDocument()
    const general = screen.getByRole('region', { name: 'General' })
    expect(within(general).getByLabelText('Name')).toBeInTheDocument()
    const locales = screen.getByRole('region', { name: 'Locales' })
    expect(within(locales).getByLabelText('Default locale')).toBeInTheDocument()
  })

  it('shows the project’s locales as named chips, with the default chosen among them', async () => {
    await renderRoute('/p/acme/settings')
    expect(
      await screen.findByRole('button', { name: 'Remove English (United States)' }),
    ).toBeInTheDocument()
    expect(
      within(chips()).getByRole('button', { name: 'Remove German (Germany)' }),
    ).toBeInTheDocument()
    const defaultLocale = screen.getByLabelText('Default locale') as HTMLSelectElement
    expect(defaultLocale.value).toBe('en-US')
    expect([...defaultLocale.options].map((option) => option.textContent)).toEqual([
      'English (United States) (en-US)',
      'German (Germany) (de-DE)',
    ])
  })

  it('adds a locale from the catalogue, by name, and saves it', async () => {
    await renderRoute('/p/acme/settings')
    await pick('fr-FR', 'fren')
    expect(
      within(chips()).getByRole('button', { name: 'Remove French (France)' }),
    ).toBeInTheDocument()
    // Chosen locales leave the list of offers.
    await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), 'fr')
    expect(screen.queryByRole('option', { name: /· fr-FR$/ })).toBeNull()
    expect(screen.getByRole('option', { name: /· fr-CA$/ })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')

    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].locales).toEqual(['en-US', 'de-DE', 'fr-FR'])
  })

  it('picks from the keyboard alone', async () => {
    await renderRoute('/p/acme/settings')
    const box = await screen.findByRole('combobox', { name: 'Locales' })
    await userEvent.type(box, 'japan')
    expect(box).toHaveAttribute('aria-expanded', 'true')
    await userEvent.keyboard('{ArrowDown}')
    expect(box).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: /· ja-JP$/ }).id,
    )
    await userEvent.keyboard('{Enter}')
    expect(
      within(chips()).getByRole('button', { name: 'Remove Japanese (Japan)' }),
    ).toBeInTheDocument()
    expect(box).toHaveValue('')
    expect(box).toHaveAttribute('aria-expanded', 'false')
  })

  it('moves the default to another chosen locale', async () => {
    await renderRoute('/p/acme/settings')
    await userEvent.selectOptions(await screen.findByLabelText('Default locale'), 'de-DE')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].defaultLocale).toBe('de-DE')
  })

  // The create form takes the first locale picked as the default; this one
  // must not, because the project already has one and every document falls
  // back to it.
  it('never moves the default itself: the project already has one', async () => {
    await renderRoute('/p/acme/settings')
    await pick('fr-FR', 'fren')
    const defaultLocale = screen.getByLabelText('Default locale') as HTMLSelectElement
    expect(defaultLocale.value).toBe('en-US')
    // Not even with its chip gone: the value stays, as an option of its own,
    // so the refusal below names the locale somebody actually chose.
    await userEvent.click(screen.getByRole('button', { name: 'Remove English (United States)' }))
    expect(defaultLocale.value).toBe('en-US')
  })

  it('refuses a default locale the project does not have, under Default locale', async () => {
    await renderRoute('/p/acme/settings')
    // The other half of the same rule, and reachable in two moves: the default
    // goes to another locale, then that locale's chip goes. Moving the default
    // is a mistake about the default, so the message goes there.
    await userEvent.selectOptions(await screen.findByLabelText('Default locale'), 'de-DE')
    await userEvent.click(screen.getByRole('button', { name: 'Remove German (Germany)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Default locale')).toHaveAccessibleDescription(
        /Choose one of the project locales as the default\./,
      ),
    )
    expect(state.projects[0].defaultLocale).toBe('en-US')
    expect(state.projects[0].locales).toEqual(['en-US', 'de-DE'])
  })

  it('refuses to drop the locale that is still the default, under Locales', async () => {
    await renderRoute('/p/acme/settings')
    await userEvent.click(
      await screen.findByRole('button', { name: 'Remove English (United States)' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // The API's own sentence, said before the round trip that would say it.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Keep en-US: it is the project's default locale\. Change the default locale first\./,
      ),
    )
    expect(state.projects[0].locales).toEqual(['en-US', 'de-DE'])
  })

  it('says a locale still has documents, under Locales, naming the first of them', async () => {
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German (Germany)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Remove the 2 documents in de-DE first\. Among them: landing\/hero, landing\/spring\./,
      ),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
    expect(state.projects[0].locales).toEqual(['en-US', 'de-DE'])
  })

  // The picker only offers what the catalogue holds, so this is the API having
  // the last word — a tag it stopped serving between the page loading and the
  // save, say. It keys such a refusal by position, and there is one input for
  // the whole list, so the message has to be moved onto it rather than left to
  // the banner.
  it('names the locales a refusal keyed by position is about, under Locales', async () => {
    server.use(
      http.patch('/api/v1/projects/:project', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not update the project.',
            // The API reports every offending position at once, and its
            // sentence names none of them: the index was the naming.
            fields: {
              'locales.2': 'Choose a locale from the list.',
              'locales.3': 'Choose a locale from the list.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute('/p/acme/settings')
    await pick('fr-FR', 'fren')
    await pick('it-IT', 'ital')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // One input holds the whole list, so the tags have to come back into the
    // sentence — otherwise every chip still looks fine and none of them is
    // the one to remove.
    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Choose a locale from the list: fr-FR, it-IT\./,
      ),
    )
    expect(screen.queryByTestId('form-banner')).toBeNull()
  })

  it('lets a locale go once nothing is written in it', async () => {
    state.documents.delete(documentId('landing/hero', 'de-DE'))
    state.documents.delete(documentId('landing/spring', 'de-DE'))
    await renderRoute('/p/acme/settings')
    await userEvent.click(await screen.findByRole('button', { name: 'Remove German (Germany)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].locales).toEqual(['en-US'])
  })

  it('keeps the chips editable while the catalogue loads', async () => {
    server.use(http.get('/api/v1/locales', async () => delay('infinite')))
    await renderRoute('/p/acme/settings')
    // Without names the chips fall back to the tag — still removable.
    const defaultLocale = (await screen.findByLabelText('Default locale')) as HTMLSelectElement
    // And the select says the tag once rather than twice.
    expect([...defaultLocale.options].map((option) => option.textContent)).toEqual([
      'en-US',
      'de-DE',
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Remove de-DE' }))
    expect(screen.queryByRole('button', { name: 'Remove de-DE' })).toBeNull()
    await userEvent.click(screen.getByRole('combobox', { name: 'Locales' }))
    // The picker's own live region; the page may hold other status regions.
    expect(screen.getAllByRole('status').map((region) => region.textContent)).toContain(LOADING)
  })

  it('says when the catalogue could not be loaded, under the field, and tries again', async () => {
    let attempts = 0
    server.use(
      http.get('/api/v1/locales', () => {
        attempts += 1
        if (attempts === 1) {
          return HttpResponse.json(
            { error: 'internal', message: 'No list today.' },
            { status: 500 },
          )
        }
        return HttpResponse.json({
          items: [
            {
              tag: 'de-DE',
              name: 'German (Germany)',
              nativeName: 'Deutsch (Deutschland)',
              direction: 'ltr',
            },
            {
              tag: 'en-US',
              name: 'English (United States)',
              nativeName: 'English (United States)',
              direction: 'ltr',
            },
            {
              tag: 'fr-FR',
              name: 'French (France)',
              nativeName: 'français (France)',
              direction: 'ltr',
            },
          ],
        })
      }),
    )
    await renderRoute('/p/acme/settings')
    const box = await screen.findByRole('combobox', { name: 'Locales' })
    await waitFor(() => expect(box).toHaveAccessibleDescription(new RegExp(FAILED)))
    expect(screen.queryByRole('alert')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: copy.tryAgain }))
    await waitFor(() => expect(box).not.toHaveAccessibleDescription(new RegExp(FAILED)))
    await pick('fr-FR', 'fr')
    expect(
      within(chips()).getByRole('button', { name: 'Remove French (France)' }),
    ).toBeInTheDocument()
  })

  it('says the role could not be worked out, rather than that you are not an owner', async () => {
    // The caller's role arrives on the project itself, which the shell reads
    // before any page under it renders — so a project that cannot be read is
    // the route's failure, said by the route, and never a verdict about the
    // person reading it.
    server.use(
      http.get('/api/v1/projects/:project', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The project store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/p/acme/settings')

    expect(await screen.findByRole('alert')).toHaveTextContent('The project store is unreachable.')
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
    expect(screen.queryByText('Only an owner can change this')).toBeNull()
  })

  it('never asks for the member list to find out who is reading', async () => {
    const requests: string[] = []
    const record = ({ request }: { request: Request }) =>
      requests.push(new URL(request.url).pathname)
    server.events.on('request:start', record)
    try {
      await renderRoute('/p/acme/settings')
      await screen.findByLabelText('Name')
      expect(requests.some((path) => path.endsWith('/members'))).toBe(false)
    } finally {
      server.events.removeListener('request:start', record)
    }
  })

  it('shows nothing to change to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    expect(
      await screen.findByRole('heading', { name: 'Only an owner can change this' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Name')).toBeNull()
    // Deleting is an owner's call too.
    expect(screen.queryByRole('button', { name: 'Delete project…' })).toBeNull()
  })
})
