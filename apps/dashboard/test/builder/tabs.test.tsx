import { describe, expect, it } from 'vitest'
import { cleanup, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http } from 'msw'
import { REASONS } from '@/lib/schema-form/simple-schema'
import { fx } from '../msw/fixtures'
import { server } from '../msw/server'
import { renderRoute } from '../render'
import { statusPill } from '../routes/status-pill'
import { builderPath, ENV, give, HERO, retype } from './world'

const SCHEMAS = '/api/v1/projects/:project/envs/:env/schemas'

describe('the two views of one component', () => {
  it('opens on the builder, with the component’s name and versions in the header', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))

    const heading = await screen.findByRole('heading', { name: 'Hero', level: 1 })
    // The name in mono beside the title, because that is what the key, the
    // `.d.ts` and the file the CLI pulls all call this thing.
    expect(heading.nextElementSibling).toHaveTextContent('hero')
    expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.getByRole('button', { name: 'Versions' })).toBeInTheDocument()
    expect(statusPill()).toHaveTextContent('Changed since published')
  })

  it('says the same thing in both tabs', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.type(await screen.findByLabelText('Title'), '!')
    await user.click(screen.getByRole('tab', { name: 'JSON' }))

    expect(await screen.findByRole('textbox', { name: 'Component' })).toHaveTextContent('"Hero!"')
  })

  it('carries an edit made in JSON back into the builder', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.click(await screen.findByRole('tab', { name: 'JSON' }))
    await screen.findByRole('textbox', { name: 'Component' })
    retype('{"type":"object","title":"Renamed","properties":{"a":{"type":"string"}}}')
    await user.click(screen.getByRole('tab', { name: 'Builder' }))

    expect(await screen.findByLabelText('Title')).toHaveValue('Renamed')
    const list = screen.getByRole('list', { name: 'Fields' })
    expect(list).toHaveTextContent('a')
  })

  it('disables the Builder tab, naming the keyword and the field', async () => {
    // `examples` is an annotation: the schema is still form-editable, and the
    // builder has no control that would write it back (§3.8).
    give('hero', {
      type: 'object',
      title: 'Hero',
      properties: { headline: { type: 'string', examples: ['Hi'] } },
    })
    const reason =
      'This component uses `examples` on `headline`, which the builder has no control for. Edit it as JSON.'
    await renderRoute(builderPath('hero'))

    const tab = await screen.findByRole('tab', { name: 'Builder' })
    expect(tab).toHaveAttribute('aria-disabled', 'true')
    expect(tab).toHaveAttribute('aria-description', reason)
    expect(screen.getByText(reason)).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true')
  })

  it('gives a form-uneditable component the §3.7 sentence, because the shape is the reason', async () => {
    give('hero', { type: 'object', properties: { a: { oneOf: [{ type: 'string' }] } } })
    await renderRoute(builderPath('hero'))

    expect(await screen.findByText(REASONS.composition)).toBeInTheDocument()
  })

  it('forces JSON and says so while the text is not JSON', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.click(await screen.findByRole('tab', { name: 'JSON' }))
    await screen.findByRole('textbox', { name: 'Component' })
    retype('{ not json')

    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-disabled', 'true'),
    )
    expect(screen.getByText('Fix the JSON first.')).toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'JSON' })).toHaveAttribute('aria-selected', 'true')
  })

  it('shows the Builder tab as loading while the library it draws from is in flight', async () => {
    give('hero', HERO)
    server.use(http.get(SCHEMAS, () => new Promise(() => {})))
    await renderRoute(builderPath('hero'))

    const tab = await screen.findByRole('tab', { name: 'Builder' })
    // Never *disabled* for an answer still on its way (§3.8): a verdict about
    // something in flight would blame the component for a round trip.
    expect(tab).not.toHaveAttribute('aria-disabled')
    expect(await screen.findByRole('status', { name: 'Loading the builder' })).toBeInTheDocument()
  })

  it('remembers the tab per project, environment and component', async () => {
    give('hero', HERO)
    const user = userEvent.setup()
    await renderRoute(builderPath('hero'))

    await user.click(await screen.findByRole('tab', { name: 'JSON' }))
    expect(window.localStorage.getItem(`quillet.builder.${fx.project.slug}.${ENV}.hero`)).toBe(
      'json',
    )

    // A second visit, on its own: one router at a time, or the screen holds
    // two of everything and every query is ambiguous.
    cleanup()
    await renderRoute(builderPath('hero'))
    expect(await screen.findByRole('tab', { name: 'JSON' })).toHaveAttribute(
      'aria-selected',
      'true',
    )

    // And not for the next component.
    cleanup()
    await renderRoute(builderPath('cta'))
    expect(await screen.findByRole('tab', { name: 'Builder' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
  })
})

/**
 * A component's instances, on the component's own page (spec §3).
 *
 * The sheet they used to live in opened only from a count that was not a link
 * when it was zero — which is the "cannot find instances" this replaces. A tab
 * is a place with an address.
 */
describe('the Instances tab', () => {
  it('lists the component’s instances beside its fields', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await userEvent.click(await screen.findByRole('tab', { name: /Instances/ }))
    const panel = await screen.findByRole('tabpanel', { name: /Instances/ })
    // One row per locale, each a link to the document itself: the validation
    // report answers per locale, and the seeded `landing/hero` has two.
    const rows = await within(panel).findAllByRole('link', { name: /landing\/hero/ })
    expect(rows).toHaveLength(2)
  })

  it('is landed on directly from the URL', async () => {
    give('hero', HERO)
    await renderRoute(`${builderPath('hero')}?tab=instances`)
    const tab = await screen.findByRole('tab', { name: /Instances/ })
    expect(tab).toHaveAttribute('aria-selected', 'true')
  })

  it('stays reachable while the draft will not parse', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await userEvent.click(await screen.findByRole('tab', { name: 'JSON' }))
    await retype('not json')

    // Builder is forced shut by an unparseable draft; Instances is not a view
    // of the draft and must not be — a new dead end in place of the old one.
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Builder' })).toHaveAttribute('aria-disabled', 'true'),
    )
    await userEvent.click(screen.getByRole('tab', { name: /Instances/ }))
    expect(await screen.findByRole('tabpanel', { name: /Instances/ })).toBeInTheDocument()
  })
})

it('offers to make the first instance from the panel that says there are none', async () => {
  give('cta', { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] })
  await renderRoute(`${builderPath('cta')}?tab=instances`)
  const panel = await screen.findByRole('tabpanel', { name: /Instances/ })
  expect(await within(panel).findByText('No instances yet')).toBeInTheDocument()

  // The action, where the emptiness is: a panel that says "none" and offers
  // nothing is the dead end this whole tab replaced.
  await userEvent.click(within(panel).getByRole('button', { name: 'New instance' }))
  expect(await screen.findByRole('dialog', { name: /New instance of/ })).toBeInTheDocument()
})
