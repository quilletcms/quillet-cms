import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { copy } from '@/lib/copy'

describe('the project list', () => {
  it('shows the loading state first', async () => {
    await renderRoute('/')
    expect(screen.getByRole('status', { name: 'Loading projects' })).toBeInTheDocument()
    // And then gets out of the way once the answer arrives.
    expect(await screen.findByRole('link', { name: /Acme/ })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading projects' })).toBeNull()
  })

  it('lists projects and links to them', async () => {
    await renderRoute('/')
    const link = await screen.findByRole('link', { name: /Acme/ })
    expect(link).toHaveAttribute('href', '/p/acme')
    // Slug and locales are on the row because they are what tells two projects
    // with similar names apart.
    expect(link).toHaveTextContent('acme')
    expect(link).toHaveTextContent('en-US, de-DE')
  })

  it('shows the empty state with a create action when there are no projects', async () => {
    state.projects = []
    await renderRoute('/')
    expect(await screen.findByRole('heading', { name: 'No projects yet' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create a project' })).toHaveAttribute(
      'href',
      '/projects/new',
    )
  })

  it('says what went wrong when the list cannot be loaded', async () => {
    server.use(
      http.get('/api/v1/projects', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The project store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    await renderRoute('/')
    expect(await screen.findByRole('alert')).toHaveTextContent('The project store is unreachable.')
    expect(screen.getByRole('button', { name: copy.tryAgain })).toBeInTheDocument()
  })
})

/** Chooses a locale from the catalogue by typing and clicking the match. */
async function pick(tag: string, typed: string) {
  await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), typed)
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`· ${tag}$`) }))
}

describe('creating a project', () => {
  it('creates a project and attaches a duplicate-slug error to the slug field', async () => {
    const { router } = await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Acme')
    // The fixture project already holds this slug.
    await userEvent.type(screen.getByLabelText('Slug'), 'acme')
    await pick('en-US', 'engl')
    await pick('de-DE', 'germ')
    await userEvent.selectOptions(screen.getByLabelText('Default locale'), 'en-US')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(/already taken/),
    )
    // The message is about one input, so it stays under that input.
    expect(screen.queryByTestId('form-banner')).toBeNull()

    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'acme-2')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme-2/docs'))
    expect(state.projects.map((project) => project.slug)).toEqual(['acme', 'acme-2'])
  })

  // Nothing exists yet, so there is no default worth keeping: the form takes
  // the first locale picked and moves it on if that chip goes, until somebody
  // chooses one themselves. Asserted through what is sent rather than what the
  // select shows: a `<select>` with nothing selected displays its first option
  // anyway, which is how a blank default used to look like a chosen one.
  it('makes the first locale picked the default, without being told', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await pick('en-US', 'engl')
    // The second one is a locale, not a new default.
    await pick('de-DE', 'germ')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(state.projects).toHaveLength(2))
    expect(state.projects[1].defaultLocale).toBe('en-US')
    expect(state.projects[1].locales).toEqual(['en-US', 'de-DE'])
  })

  it('moves that default on when the chip it names goes', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await pick('en-US', 'engl')
    await pick('de-DE', 'germ')
    await userEvent.click(screen.getByRole('button', { name: 'Remove English (United States)' }))
    // And with no locales left there is nothing for it to be, which the select
    // says rather than showing a locale that is no longer chosen.
    await userEvent.click(screen.getByRole('button', { name: 'Remove German (Germany)' }))
    expect(screen.getByLabelText('Default locale')).toHaveDisplayValue('Choose the locales first')

    await pick('de-DE', 'germ')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(state.projects).toHaveLength(2))
    expect(state.projects[1].defaultLocale).toBe('de-DE')
  })

  it('refuses a default locale the project does not have, without asking the server', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await pick('en-US', 'engl')
    await pick('de-DE', 'germ')
    // Chosen by hand, so the form stops keeping it in step: taking away the
    // chip it names is a mistake to be told about rather than a move to make
    // on somebody's behalf.
    await userEvent.selectOptions(screen.getByLabelText('Default locale'), 'de-DE')
    await userEvent.click(screen.getByRole('button', { name: 'Remove German (Germany)' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Default locale')).toHaveAccessibleDescription(
        /Choose one of the project locales as the default\./,
      ),
    )
    expect(state.projects).toHaveLength(1)
  })

  it('refuses to create a project with no locale, without asking the server', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByRole('combobox', { name: 'Locales' })).toHaveAccessibleDescription(
        /Choose at least one locale\./,
      ),
    )
    expect(state.projects).toHaveLength(1)
  })

  it('says how a slug may be spelled, under the slug', async () => {
    await renderRoute('/projects/new')
    expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(
      'Used in URLs and the CLI; cannot be changed later.',
    )
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.type(screen.getByLabelText('Slug'), 'Not A Slug')
    await pick('en-US', 'engl')
    await userEvent.selectOptions(screen.getByLabelText('Default locale'), 'en-US')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(/lowercase letters/),
    )
  })
})
