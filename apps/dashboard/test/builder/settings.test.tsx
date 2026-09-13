import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { server } from '../msw/server'
import { state } from '../msw/state'
import { renderRoute } from '../render'
import { builderPath, give, HERO } from './world'

const PUT = '/api/v1/projects/:project/envs/:env/documents/*'

describe('a component’s own settings', () => {
  it('offers the five settings, with the name disabled on an existing component', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))

    expect(await screen.findByLabelText('Name')).toBeDisabled()
    expect(screen.getByLabelText('Name')).toHaveValue('hero')
    expect(screen.getByLabelText('Title')).toHaveValue('Hero')
    expect(screen.getByLabelText('Description')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Preview field' })).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: 'Singleton' })).not.toBeChecked()
    expect(
      screen.getByText(
        'One instance, at `_singletons/hero`. The library opens it instead of creating instances.',
      ),
    ).toBeInTheDocument()
  })

  it('does not tell an existing component its own name is taken', async () => {
    // Its name is in the library because it *is* in the library: the box is
    // disabled, there is nothing to fix, and a refusal under it is the screen
    // shouting about a component that is perfectly fine.
    give('hero', HERO)
    await renderRoute(builderPath('hero'))

    expect(await screen.findByLabelText('Name')).toBeValid()
    expect(
      screen.queryByText('A component with this name already exists in this environment.'),
    ).not.toBeInTheDocument()
  })

  it('offers only the text fields as a preview, None first', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.click(await screen.findByRole('combobox', { name: 'Preview field' }))
    const options = screen.getAllByRole('option').map((option) => option.textContent)
    // `headline` and `sku` hold text; `image` is media and `cta` a component —
    // and `content.x-quillet.preview` is refused outright for anything whose
    // emitted `type` is not `string` (`checkPreview`, the API).
    expect(options).toEqual(['None', 'headline', 'sku'])
  })

  it('writes the title into both the body and the document title', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    const title = await screen.findByLabelText('Title')
    await user.clear(title)
    await user.type(title, 'Hero block')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => {
      const saved = state.documents.get('_schemas/hero@en-US')!
      expect((saved.content as { title: string }).title).toBe('Hero block')
      expect(saved.title).toBe('Hero block')
    })
  })

  it('says how long a title and a description may be', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.clear(await screen.findByLabelText('Title'))
    await user.paste('x'.repeat(81))
    expect(screen.getByText('Use at most 80 characters.')).toBeInTheDocument()

    await user.click(screen.getByLabelText('Description'))
    await user.paste('y'.repeat(501))
    expect(screen.getByText('Use at most 500 characters.')).toBeInTheDocument()
  })

  it('puts the server’s refusal of a preview field under that control', async () => {
    give('hero', HERO)
    server.use(
      http.put(PUT, () =>
        HttpResponse.json(
          {
            error: 'validation_failed',
            message: 'Could not save the document.',
            fields: { 'content.x-quillet.preview': 'The preview field must be a text field.' },
          },
          { status: 422 },
        ),
      ),
    )
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    // Something to save, because Save is refused with nothing to send.
    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(await screen.findByText('The preview field must be a text field.')).toBeInTheDocument()
    expect(screen.getByRole('combobox', { name: 'Preview field' })).toHaveAttribute(
      'aria-invalid',
      'true',
    )
    // Placed, so there is nothing left for the banner to say.
    expect(screen.queryByText('Could not save this component')).toBeNull()
  })

  it('offers a name box on the New component screen, focused', async () => {
    await renderRoute(`/p/acme/components/new`)

    const name = await screen.findByLabelText('Name')
    expect(name).toBeEnabled()
    expect(name).toHaveFocus()
    expect(screen.getByLabelText('Title')).toHaveValue('')
    expect(
      screen.getByText(
        'One instance, at `_singletons/<name>`. The library opens it instead of creating instances.',
      ),
    ).toBeInTheDocument()
  })

  it('refuses a name the environment already holds, and one outside the grammar', async () => {
    const user = userEvent.setup()
    await renderRoute(`/p/acme/components/new`)

    const name = await screen.findByLabelText('Name')
    await user.type(name, 'Hero')
    expect(
      screen.getByText('Use lowercase letters, digits and dashes — landing-hero.'),
    ).toBeInTheDocument()

    await user.clear(name)
    await user.type(name, 'hero')
    expect(
      screen.getByText('A component with this name already exists in this environment.'),
    ).toBeInTheDocument()

    await user.clear(name)
    await user.type(name, 'link')
    expect(screen.getByText('`link` is reserved for the generated types.')).toBeInTheDocument()

    // The other two the New component dialog used to prove, now that this
    // screen is the only door: an underscore is legal in a *key* and not in a
    // component name (`component-name.ts`), and `ref` was always reserved.
    await user.clear(name)
    await user.type(name, 'my_thing')
    expect(
      screen.getByText('Use lowercase letters, digits and dashes — landing-hero.'),
    ).toBeInTheDocument()

    await user.clear(name)
    await user.type(name, 'ref')
    expect(screen.getByText('`ref` is reserved for the generated types.')).toBeInTheDocument()
  })
})
