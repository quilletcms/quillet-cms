import { describe, expect, it } from 'vitest'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { expectBarVersion, statusPill } from '../routes/status-pill'
import { builderPath, give, HERO } from './world'

/** The sticky bar at the top of `main` (spec §3.4): the breadcrumb's row. */
const pageBar = () => screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!

/** Default-variant buttons are the violet ones (spec §4), and a view has one. */
const violet = () => Array.from(document.querySelectorAll<HTMLElement>('button.bg-action'))

/** Whether `a` comes before `b` in the document. */
const before = (a: Node, b: Node) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

describe('the builder’s page bar', () => {
  it('holds the builder’s actions, with Publish the one primary and last', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await screen.findByRole('heading', { name: 'Hero', level: 1 })

    const bar = pageBar()
    expect(screen.getByRole('main')).toContainElement(bar)
    // No project crumb: the header's switcher names the project (spec §3.4).
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent(
      /^Components\s*\/\s*hero$/,
    )
    const save = within(bar).getByRole('button', { name: 'Save' })
    const publish = within(bar).getByRole('button', { name: 'Publish' })
    expect(within(bar).getByRole('button', { name: 'Versions' })).toBeInTheDocument()
    // The editor's order (spec §5.3): the quiet ones first, then Save, then
    // Publish, where the eye ends the row.
    expect(save).toHaveAttribute('data-variant', 'outline')
    expect(within(bar).getAllByRole('button').at(-1)).toBe(publish)
    expect(violet()).toEqual([publish])
    // Components has no panel, the builder included (spec §3.3, §5.5).
    expect(screen.queryByRole('complementary', { name: 'Project' })).toBeNull()
  })

  it('says where the component stands as the editor does: a pill after the breadcrumb', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await screen.findByRole('heading', { name: 'Hero', level: 1 })

    const bar = pageBar()
    // `_schemas/hero` is v2 over a published v1 (the seed).
    const pill = statusPill()
    expect(pill).toHaveTextContent('Changed since published')
    const versions = within(bar).getByRole('button', { name: 'Versions' })
    expect(before(screen.getByRole('navigation', { name: 'Breadcrumb' }), pill)).toBe(true)
    expect(before(pill, versions)).toBe(true)
    // The version is in the pill's tooltip, not beside it as a bare `v2`, and
    // the old "Published v1" pill among the actions is gone.
    expect(within(bar).queryByText('v2')).toBeNull()
    expect(within(bar).queryByText(/^Published v/)).toBeNull()
    await expectBarVersion('Version 2 · version 1 is published')
  })

  it('draws Versions quiet, with the history icon, as the editor draws History', async () => {
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await screen.findByRole('heading', { name: 'Hero', level: 1 })

    const versions = within(pageBar()).getByRole('button', { name: 'Versions' })
    expect(versions).toHaveAttribute('data-variant', 'ghost')
    expect(versions.querySelector('svg.lucide-history')).not.toBeNull()
  })

  it('keeps a field’s own Save quiet beside the bar’s Publish', async () => {
    const user = userEvent.setup()
    give('hero', HERO)
    await renderRoute(builderPath('hero'))
    await screen.findByRole('list', { name: 'Fields' })

    await user.click(screen.getByRole('button', { name: 'Add field' }))
    expect(screen.getByRole('button', { name: 'Save the new field' })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    expect(violet()).toEqual([within(pageBar()).getByRole('button', { name: 'Publish' })])
  })

  it('makes Save the primary on a new component, where there is nothing to publish yet', async () => {
    await renderRoute(`/p/${fx.project.slug}/components/new`)
    await screen.findByRole('heading', { name: 'New component', level: 1 })

    const bar = pageBar()
    expect(within(bar).queryByRole('button', { name: 'Publish' })).toBeNull()
    expect(violet()).toEqual([within(bar).getByRole('button', { name: 'Save' })])
  })

  it('keeps the first instance quiet on the Instances tab', async () => {
    give('cta', { type: 'object', properties: { label: { type: 'string' } }, required: ['label'] })
    await renderRoute(`${builderPath('cta')}?tab=instances`)
    const panel = await screen.findByRole('tabpanel', { name: /Instances/ })
    await within(panel).findByText('No instances yet')

    expect(within(panel).getByRole('button', { name: 'New instance' })).toHaveAttribute(
      'data-variant',
      'outline',
    )
    expect(violet()).toEqual([within(pageBar()).getByRole('button', { name: 'Publish' })])
  })
})

describe('version mode’s page bar', () => {
  it('holds the list of versions, and the restore is the one primary', async () => {
    give('hero', HERO)
    await renderRoute(`${builderPath('hero')}?version=1`)
    const restore = await screen.findByRole('button', { name: 'Restore as new draft' })

    const bar = pageBar()
    expect(screen.getByRole('main')).toContainElement(bar)
    const versions = within(bar).getByRole('button', { name: 'Versions' })
    // Version mode's own trigger keeps its outline, and no status is drawn:
    // a past version is not where the component stands.
    expect(versions).toHaveAttribute('data-variant', 'outline')
    expect(within(bar).queryByText(/^(Draft|Published|Changed since published)$/)).toBeNull()
    expect(within(bar).queryByRole('button', { name: 'Save' })).toBeNull()
    expect(violet()).toEqual([restore])
  })
})
