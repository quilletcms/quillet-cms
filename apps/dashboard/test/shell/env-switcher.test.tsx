import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'

/** The switcher, wherever on the page it happens to be drawn. */
const switcher = () => screen.getByRole('combobox', { name: 'Environment' })

describe('the environment switcher', () => {
  // A real label rather than an aria-label, hidden from sight in the header,
  // where its place after the project says what it is (spec §3.1) — but kept
  // in the markup, so the combobox keeps its name for a screen reader.
  it('names the environment picker with a label only a screen reader sees', async () => {
    await renderRoute('/p/acme/content')
    const label = await screen.findByText('Environment', { selector: 'label' })
    expect(label).toHaveClass('sr-only')
    expect(switcher()).toBeInTheDocument()
    expect(switcher()).not.toHaveAttribute('aria-label')
  })

  it('shows the default environment when the URL does not name one', async () => {
    await renderRoute('/p/acme/content')
    expect(switcher()).toHaveTextContent('Main')
  })

  // An `?env=` that named an environment which has since been deleted is not an
  // error page: the project still has a default, and that is what it falls to.
  it('falls back to the default when the URL names an environment that is gone', async () => {
    await renderRoute('/p/acme/content?env=gone')
    expect(switcher()).toHaveTextContent('Main')
  })

  it('changes the environment and stays on the page', async () => {
    const { router } = await renderRoute('/p/acme/content?env=main')
    await userEvent.click(switcher())
    await userEvent.click(await screen.findByRole('option', { name: 'Staging' }))

    await waitFor(() => expect(router.state.location.search).toEqual({ env: 'staging' }))
    // The point of the whole thing: switching environments on a page keeps you
    // on that page rather than sending you back to the top of the project.
    expect(router.state.location.pathname).toBe('/p/acme/content')
    await waitFor(() => expect(switcher()).toHaveTextContent('Staging'))
  })
})
