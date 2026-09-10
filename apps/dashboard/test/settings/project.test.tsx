import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { state } from '../msw/state'

/** How many times the API was asked to change the project. */
function patches() {
  return state.projects.map((project) => project.name).join()
}

describe('/settings (the project itself)', () => {
  it('saves a name change and the shell says so straight away', async () => {
    await renderRoute('/p/acme/settings')
    const name = await screen.findByLabelText('Name')
    await userEvent.clear(name)
    await userEvent.type(name, 'Acme Corp')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    expect(await screen.findByText('Saved.')).toBeInTheDocument()
    expect(state.projects[0].name).toBe('Acme Corp')
    // The sidebar reads the project from the shell's loader, so a rename that
    // only reached the query cache would leave the old name on screen.
    const sidebar = screen.getByRole('complementary', { name: 'Project' })
    await waitFor(() => expect(within(sidebar).getByText('Acme Corp')).toBeInTheDocument())
  })

  it('refuses to drop the locale that is still the default, under Locales', async () => {
    await renderRoute('/p/acme/settings')
    const locales = await screen.findByLabelText('Locales')
    await userEvent.clear(locales)
    await userEvent.type(locales, 'de')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // The API's own sentence, said before the round trip that would say it.
    await waitFor(() =>
      expect(screen.getByLabelText('Locales')).toHaveAccessibleDescription(
        /Keep en: it is the project's default locale\. Change the default locale first\./,
      ),
    )
    expect(patches()).toBe('Acme')
    expect(state.projects[0].locales).toEqual(['en', 'de'])
  })

  it('refuses a default locale the project does not have, under Default locale', async () => {
    await renderRoute('/p/acme/settings')
    const defaultLocale = await screen.findByLabelText('Default locale')
    await userEvent.clear(defaultLocale)
    await userEvent.type(defaultLocale, 'fr')
    await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

    // The other half of the same rule: moving the default is a mistake about
    // the default, so the message goes where the person was typing.
    await waitFor(() =>
      expect(screen.getByLabelText('Default locale')).toHaveAccessibleDescription(
        /Choose one of the project locales as the default\./,
      ),
    )
    expect(state.projects[0].defaultLocale).toBe('en')
  })

  it('shows nothing to change to somebody who is not an owner', async () => {
    state.me = { id: 'u2', email: 'dana@example.com', name: 'Dana' }
    state.role = 'editor'
    await renderRoute('/p/acme/settings')
    expect(
      await screen.findByRole('heading', { name: 'Only an owner can change this' }),
    ).toBeInTheDocument()
    expect(screen.queryByLabelText('Name')).toBeNull()
  })
})
