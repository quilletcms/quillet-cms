import { describe, expect, it } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { state } from '../msw/state'
import { renderRoute } from '../render'

const path = `/p/${fx.project.slug}/components`

/** The Duplicate dialog, open on a component. */
async function openDialog(label: string) {
  const user = userEvent.setup()
  const rendered = await renderRoute(path)
  const table = await screen.findByRole('table', { name: 'Components' })
  const row = within(table).getByRole('row', { name: new RegExp(`^${label}`) })
  await user.click(within(row).getByRole('button', { name: `Actions for ${label}` }))
  await user.click(screen.getByRole('menuitem', { name: 'Duplicate' }))
  return {
    user,
    ...rendered,
    dialog: await screen.findByRole('dialog', { name: `Duplicate ${label}` }),
  }
}

describe('duplicating a component', () => {
  it('copies the body under a new name, and says what the copy is not', async () => {
    const { user, router, dialog } = await openDialog('hero')

    expect(within(dialog).getByLabelText('Name')).toHaveValue('hero-copy')
    expect(
      within(dialog).getByText('The copy has no published version and no instances.'),
    ).toBeInTheDocument()
    await user.click(within(dialog).getByRole('button', { name: 'Duplicate component' }))

    await waitFor(() => expect(state.documents.has('_schemas/hero-copy@en-US')).toBe(true))
    const copy = state.documents.get('_schemas/hero-copy@en-US')!
    expect(copy.content).toEqual(state.documents.get('_schemas/hero@en-US')!.content)
    // A duplicate is a draft: `hero` is published v1 and this one is nothing.
    expect(copy.publishedVersion).toBeNull()
    expect(state.versions.get('_schemas/hero-copy@en-US')?.[0].message).toBe('Duplicated from hero')
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components/hero-copy`),
    )
  })

  it('says where a duplicated singleton’s instance will live', async () => {
    const { user, dialog } = await openDialog('Settings')

    const name = within(dialog).getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'site')

    expect(
      await within(dialog).findByText(
        'The copy has no published version and no instances. Its one instance will live at `_singletons/site`.',
      ),
    ).toBeInTheDocument()
  })

  it('refuses a name the environment already holds, under the Name box', async () => {
    const { user, dialog } = await openDialog('hero')

    const name = within(dialog).getByLabelText('Name')
    await user.clear(name)
    await user.type(name, 'cta')
    await user.click(within(dialog).getByRole('button', { name: 'Duplicate component' }))

    await waitFor(() =>
      expect(name).toHaveAccessibleDescription(
        /A component with this name already exists in this environment\./,
      ),
    )
    expect(state.documents.has('_schemas/cta@en-US')).toBe(true)
    expect(state.documents.get('_schemas/cta@en-US')!.content).toEqual(fx.ctaSchema)
  })
})
