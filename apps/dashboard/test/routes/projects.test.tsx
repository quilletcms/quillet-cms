import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { renderRoute } from '../render'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { fx } from '../msw/fixtures'
import { gate } from '../msw/gate'
import { copy } from '@/lib/copy'
import { environmentCopy } from '@/components/settings/environment-fields'

describe('the project list', () => {
  it('shows the loading state first', async () => {
    await renderRoute('/')
    expect(screen.getByRole('status', { name: 'Loading projects' })).toBeInTheDocument()
    // And then gets out of the way once the answer arrives.
    expect(await screen.findByRole('link', { name: /Acme/ })).toBeInTheDocument()
    expect(screen.queryByRole('status', { name: 'Loading projects' })).toBeNull()
  })

  it('draws each project as a card that links to it by name', async () => {
    // Two hours old, so the date is one a person reads rather than a stamp.
    state.projects[0].createdAt = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString()
    await renderRoute('/')
    // Named by the project alone: the slug, the locales and the date are
    // read with it, not as part of what the link is called.
    const link = await screen.findByRole('link', { name: 'Acme' })
    expect(link).toHaveAttribute('href', '/p/acme')
    // Slug and locales are on the card because they are what tells two
    // projects with similar names apart.
    expect(link).toHaveTextContent('acme')
    expect(link).toHaveTextContent('en-US, de-DE')
    expect(link).toHaveTextContent('Created 2 hours ago')
    expect(link).toHaveAccessibleDescription(/acme.*en-US, de-DE.*Created 2 hours ago/)
  })

  it('offers New project in the page header once there is a list', async () => {
    await renderRoute('/')
    expect(await screen.findByRole('heading', { level: 1, name: 'Projects' })).toBeInTheDocument()
    expect(
      screen.getByText('Each project is one site: its own documents, environments and keys.'),
    ).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'New project' })).toHaveAttribute(
      'href',
      '/projects/new',
    )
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

  it('draws the shared header: the mark, the theme and the account menu', async () => {
    await renderRoute('/')
    const header = within(screen.getByRole('banner'))
    expect(header.getByRole('link', { name: 'All projects' })).toHaveAttribute('href', '/')
    expect(header.getByText('Quillet')).toBeInTheDocument()
    expect(header.getByRole('button', { name: /theme/i })).toBeInTheDocument()

    // The session is behind the initials, as it is inside a project — and
    // with no project, the menu has no environments to offer.
    await userEvent.click(header.getByRole('button', { name: 'Account menu' }))
    const menu = within(await screen.findByRole('menu'))
    expect(menu.getByText(fx.user.email)).toBeInTheDocument()
    expect(menu.getByRole('menuitem', { name: copy.account })).toHaveAttribute('href', '/account')
    expect(menu.getByRole('menuitem', { name: copy.signOut })).toBeInTheDocument()
    expect(menu.queryByText('Search content')).toBeNull()
    expect(menu.queryByText('Environment')).toBeNull()
  })

  it('signs out from the account menu', async () => {
    const { router } = await renderRoute('/')
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.signOut }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('has the skip link, and the content landmark it jumps to', async () => {
    await renderRoute('/')
    const skip = screen.getByRole('link', { name: 'Skip to content' })
    expect(skip).toHaveAttribute('href', '#content')
    await userEvent.click(skip)
    expect(screen.getByRole('main')).toHaveAttribute('id', 'content')
    expect(screen.getByRole('main')).toHaveFocus()
  })

  it('leaves focus where the browser put it on the first load', async () => {
    await renderRoute('/')
    await screen.findByRole('link', { name: 'Acme' })
    expect(screen.getByRole('main')).not.toHaveFocus()
  })

  it('moves focus to the content when the account menu opens another page', async () => {
    const { router } = await renderRoute('/')
    await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: copy.account }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/account/tokens'))
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
  })

  it('moves focus to the content on arriving from inside a project', async () => {
    const { router } = await renderRoute('/p/acme/content')
    await userEvent.click(await screen.findByRole('link', { name: 'All projects' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
    await waitFor(() => expect(screen.getByRole('main')).toHaveFocus())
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

/** Adds an environment the way somebody would: type the key, press Add. */
async function addEnvironment(key: string) {
  await userEvent.type(screen.getByLabelText(environmentCopy.addLabel), key)
  await userEvent.click(screen.getByRole('button', { name: 'Add' }))
}

/** The body of the last `POST /projects` the form sent. */
function lastCreateBody(): Record<string, unknown> {
  const body = sent.at(-1)
  if (!body) throw new Error('The form sent no create request.')
  return body
}

/** Every create body the form has sent, in order. */
const sent: Record<string, unknown>[] = []

beforeEach(() => {
  sent.length = 0
  // Watches rather than replaces: the double still answers, so the assertions
  // about what the form *did* stay true beside the ones about what it sent.
  server.events.on('request:start', ({ request }) => {
    if (request.method !== 'POST' || !request.url.endsWith('/api/v1/projects')) return
    void request
      .clone()
      .json()
      .then((body) => sent.push(body as Record<string, unknown>))
      .catch(() => undefined)
  })
})

afterEach(() => server.events.removeAllListeners())

/** Chooses a locale from the catalogue by typing and clicking the match. */
async function pick(tag: string, typed: string) {
  await userEvent.type(screen.getByRole('combobox', { name: 'Locales' }), typed)
  await userEvent.click(await screen.findByRole('option', { name: new RegExp(`· ${tag}$`) }))
}

describe('the environments a project is created with', () => {
  /** Everything but the environments, so each test only says its own part. */
  async function fillTheRest(slug: string) {
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), slug)
    await pick('en-US', 'engl')
  }

  it('starts on prod, and says so rather than implying it', async () => {
    await renderRoute('/projects/new')

    // On the screen, because a default nobody can see is a default nobody can
    // change — and this is the one that replaced `main`.
    expect(screen.getByRole('button', { name: 'Remove Prod' })).toBeInTheDocument()
    expect(screen.getByLabelText('Default environment')).toHaveDisplayValue('Prod (prod)')
  })

  it('sends the environments that were added, and the one chosen as default', async () => {
    await renderRoute('/projects/new')
    await fillTheRest('beta')
    await addEnvironment('staging')
    await addEnvironment('qa')
    await userEvent.selectOptions(screen.getByLabelText('Default environment'), 'staging')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(state.projects).toHaveLength(2))
    expect(lastCreateBody()).toMatchObject({
      // Keys alone: the API names an environment after its key, and a form that
      // sent `Staging` would be handing back the server's own default.
      environments: [{ key: 'prod' }, { key: 'staging' }, { key: 'qa' }],
      defaultEnvironment: 'staging',
    })
  })

  it('lets the default be taken away entirely and rebuilt', async () => {
    await renderRoute('/projects/new')
    await fillTheRest('beta')
    await userEvent.click(screen.getByRole('button', { name: 'Remove Prod' }))
    expect(screen.getByLabelText('Default environment')).toHaveDisplayValue(
      'Add an environment first',
    )

    await addEnvironment('live')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(state.projects).toHaveLength(2))
    // The default followed the list rather than being left naming nothing.
    expect(lastCreateBody()).toMatchObject({
      environments: [{ key: 'live' }],
      defaultEnvironment: 'live',
    })
  })

  it('refuses a key the API would refuse, before asking it', async () => {
    await renderRoute('/projects/new')

    await userEvent.type(screen.getByLabelText(environmentCopy.addLabel), 'Staging Two')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(environmentCopy.badKey)
    expect(screen.queryByRole('button', { name: /^Remove Staging/ })).toBeNull()
  })

  it('refuses a key the project already has, and the ones delivery has taken', async () => {
    await renderRoute('/projects/new')

    await userEvent.type(screen.getByLabelText(environmentCopy.addLabel), 'prod')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(environmentCopy.duplicate)

    await userEvent.clear(screen.getByLabelText(environmentCopy.addLabel))
    await userEvent.type(screen.getByLabelText(environmentCopy.addLabel), 'assets')
    await userEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(await screen.findByRole('alert')).toHaveTextContent(environmentCopy.reserved('assets'))
  })

  it('will not create a project with no environment at all', async () => {
    await renderRoute('/projects/new')
    await fillTheRest('beta')
    await userEvent.click(screen.getByRole('button', { name: 'Remove Prod' }))
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByLabelText(environmentCopy.addLabel)).toHaveAccessibleDescription(
        new RegExp(environmentCopy.chooseOne),
      ),
    )
    expect(state.projects).toHaveLength(1)
  })

  it('puts a refusal about one row under the field that draws the rows', async () => {
    // The API keys this by position, and the form has one control holding the
    // whole list — so the message has to be moved onto it and say which key it
    // was about, or it lands under nothing.
    server.use(
      http.post('/api/v1/projects', () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not create the project.',
            fields: {
              'environments.1.key': 'This project already has an environment with that key.',
            },
          },
          { status: 422 },
        ),
      ),
    )
    await renderRoute('/projects/new')
    await fillTheRest('beta')
    await addEnvironment('staging')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByLabelText(environmentCopy.addLabel)).toHaveAccessibleDescription(
        /already has an environment with that key: staging\./,
      ),
    )
  })

  it('adds the key on Enter rather than creating the project', async () => {
    await renderRoute('/projects/new')
    await fillTheRest('beta')
    await userEvent.type(screen.getByLabelText(environmentCopy.addLabel), 'staging{Enter}')

    expect(screen.getByRole('button', { name: 'Remove Staging' })).toBeInTheDocument()
    // The form is still here, and nothing was created by the keystroke.
    expect(screen.getByRole('button', { name: 'Create project' })).toBeInTheDocument()
    expect(state.projects).toHaveLength(1)
  })
})

describe('creating a project', () => {
  it('sits under the shared header, with the way back as a crumb', async () => {
    await renderRoute('/projects/new')
    const header = within(screen.getByRole('banner'))
    expect(header.getByRole('link', { name: 'Projects' })).toHaveAttribute('href', '/')
    expect(header.getByRole('button', { name: 'Account menu' })).toBeInTheDocument()
    // The form is the page's content, not the header's.
    expect(within(screen.getByRole('main')).getByLabelText('Name')).toBeInTheDocument()
  })

  it('creates a project and attaches a duplicate-slug error to the slug field', async () => {
    const { router } = await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Acme')
    // The fixture project already holds this slug.
    await userEvent.clear(screen.getByLabelText('Slug'))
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

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/acme-2/content'))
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
    await userEvent.clear(screen.getByLabelText('Slug'))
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
    await userEvent.clear(screen.getByLabelText('Slug'))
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
    await userEvent.clear(screen.getByLabelText('Slug'))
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
    await userEvent.clear(screen.getByLabelText('Slug'))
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
      'Filled in from the name. It cannot be changed later.',
    )
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'Not A Slug')
    await pick('en-US', 'engl')
    await userEvent.selectOptions(screen.getByLabelText('Default locale'), 'en-US')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() =>
      expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(/lowercase letters/),
    )
  })

  it('fills the slug in from the name until it is typed in', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Acme Marketing')
    expect(screen.getByLabelText('Slug')).toHaveValue('acme-marketing')
    expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(/Filled in from the name/)
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'acme')
    await userEvent.type(screen.getByLabelText('Name'), ' Two')
    expect(screen.getByLabelText('Slug')).toHaveValue('acme')
    expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription('Cannot be changed later.')
  })

  it('follows the name again once the slug is cleared', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Slug'), 'acme')
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Name'), 'Beta Site')

    expect(screen.getByLabelText('Slug')).toHaveValue('beta-site')
    expect(screen.getByLabelText('Slug')).toHaveAccessibleDescription(
      'Filled in from the name. It cannot be changed later.',
    )
  })

  it('leaves the slug empty for a name with nothing to derive', async () => {
    await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Проект')
    expect(screen.getByLabelText('Slug')).toHaveValue('')

    await userEvent.type(screen.getByLabelText('Slug'), 'proekt')
    await pick('en-US', 'engl')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(state.projects).toHaveLength(2))
    expect(lastCreateBody()).toMatchObject({ name: 'Проект', slug: 'proekt' })
  })

  it('clears the default-locale error as soon as a locale is picked', async () => {
    await renderRoute('/projects/new')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Default locale')).toHaveAttribute('aria-invalid', 'true'),
    )
    await pick('en-US', 'engl')
    await waitFor(() =>
      expect(screen.getByLabelText('Default locale')).not.toHaveAttribute('aria-invalid'),
    )
  })

  it('clears the slug error as soon as the name fills the slug in', async () => {
    await renderRoute('/projects/new')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() =>
      expect(screen.getByLabelText('Slug')).toHaveAttribute('aria-invalid', 'true'),
    )
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await waitFor(() => expect(screen.getByLabelText('Slug')).not.toHaveAttribute('aria-invalid'))
  })

  it('sends one request however many times the button is pressed', async () => {
    // Held in flight, so the second press lands while the first is still out;
    // a resolver that returns nothing hands the request on to the seeded one.
    const { held, release } = gate()
    server.use(
      http.post('/api/v1/projects', async () => {
        await held
      }),
    )
    const { router } = await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await pick('en-US', 'engl')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    const busy = await screen.findByRole('button', { name: 'Creating…' })
    expect(busy).toBeDisabled()
    await userEvent.click(busy)
    release()

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/beta/content'))
    expect(sent).toHaveLength(1)
  })

  it('stays creating between the answer and the new page', async () => {
    const { router } = await renderRoute('/projects/new')
    // The route change held at the history, so the page is still here after
    // the create has answered: that gap is where a second press used to land.
    const { held, release } = gate()
    let leaving = false
    router.history.block({
      blockerFn: async () => {
        leaving = true
        await held
        return false
      },
      enableBeforeUnload: false,
    })
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await pick('en-US', 'engl')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(leaving).toBe(true))
    expect(state.projects).toHaveLength(2)
    const busy = screen.getByRole('button', { name: 'Creating…' })
    expect(busy).toBeDisabled()
    await userEvent.click(busy)
    expect(sent).toHaveLength(1)

    release()
    await waitFor(() => expect(router.state.location.pathname).toBe('/p/beta/content'))
    expect(sent).toHaveLength(1)
  })

  it('arrives in the new project and says it is ready', async () => {
    const { router } = await renderRoute('/projects/new')
    await userEvent.type(screen.getByLabelText('Name'), 'Beta')
    await userEvent.clear(screen.getByLabelText('Slug'))
    await userEvent.type(screen.getByLabelText('Slug'), 'beta')
    await pick('en-US', 'engl')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/p/beta/content'))
    expect(await screen.findByText('Beta is ready')).toBeInTheDocument()
  })
})
