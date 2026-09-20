import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { renderRoute } from '../render'
import { fx } from '../msw/fixtures'
import { documentId, state } from '../msw/state'
import { retype } from './world'

/** The component page, at whichever tab the URL asks for. */
function open(name: string, tab?: string) {
  const query = tab === undefined ? '' : `?tab=${tab}`
  return renderRoute(`/p/${fx.project.slug}/components/${name}${query}`)
}

describe('the Preview tab', () => {
  it('is offered beside Builder, JSON and Instances', async () => {
    await open('hero')
    expect(await screen.findByRole('tab', { name: 'Content preview' })).toBeInTheDocument()
  })

  it('lands there directly from the URL', async () => {
    await open('hero', 'preview')
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Content preview' })).toHaveAttribute(
        'aria-selected',
        'true',
      )
    })
  })

  it('draws placeholder content by default', async () => {
    await open('hero', 'preview')
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
    await waitFor(() => {
      // `hero`'s first plain string is its heading, filled from its label.
      expect(frame.contentDocument?.body.textContent).not.toBe('')
    })
    expect(screen.getByRole('combobox', { name: 'Preview data' })).toHaveTextContent('Placeholder')
  })

  it('offers the component instances as preview data', async () => {
    await open('hero', 'preview')
    await userEvent.click(await screen.findByRole('combobox', { name: 'Preview data' }))
    expect(await screen.findByRole('option', { name: /Placeholder/ })).toBeInTheDocument()
    // The seeded `landing/hero` is bound to `hero` in both locales, so each is
    // offered too.
    expect(screen.getAllByRole('option', { name: /landing\/hero/ })).toHaveLength(2)
  })

  it('offers a width for each device', async () => {
    await open('hero', 'preview')
    expect(await screen.findByRole('radio', { name: 'Phone' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Tablet' })).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: 'Desktop' })).toBeInTheDocument()
  })

  it('draws exactly one heading for several plain strings, matching the live pane', async () => {
    // C2: the live pane and this tab must draw identically — both now call
    // `RenderedPreview` once over the whole field list, so three plain
    // strings draw one `h1` here exactly as they do in
    // `test/editor/preview-pane.test.tsx`'s matching regression test.
    state.documents.set(
      documentId('_schemas/multi-heading', 'en-US'),
      fx.documentView({
        key: '_schemas/multi-heading',
        title: null,
        content: {
          type: 'object',
          title: 'Multi heading',
          properties: {
            one: { type: 'string' },
            two: { type: 'string' },
            three: { type: 'string' },
          },
          required: ['one'],
          additionalProperties: false,
          'x-quillet': { order: ['one', 'two', 'three'] },
        },
      }),
    )
    await open('multi-heading', 'preview')
    const frame = (await screen.findByTitle('Preview')) as HTMLIFrameElement
    await waitFor(() => {
      expect(frame.contentDocument?.querySelectorAll('h1')).toHaveLength(1)
    })
  })

  it('is blocked while the draft will not parse, as the Builder tab is', async () => {
    // Design §7.1: Preview is a view of the draft, so the rule that already
    // exists for a draft that will not parse applies to it unchanged.
    await open('hero')
    await userEvent.click(await screen.findByRole('tab', { name: 'JSON' }))
    await screen.findByRole('textbox', { name: 'Component' })
    retype('{ not json')
    await waitFor(() => {
      expect(screen.getByRole('tab', { name: 'Content preview' })).toHaveAttribute(
        'aria-disabled',
        'true',
      )
    })
  })
})
