import { expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'

/**
 * The Schemas page is the Components page now (§6.1), and every link into the
 * old address is one somebody already has.
 */
it('sends the old schemas address to Components, keeping the environment', async () => {
  const { router } = await renderRoute(`/p/${fx.project.slug}/schemas?env=staging`)

  expect(await screen.findByRole('heading', { name: 'Components', level: 1 })).toBeInTheDocument()
  expect(router.state.location.pathname).toBe(`/p/${fx.project.slug}/components`)
  expect(router.state.location.search).toEqual({ env: 'staging' })
})

it('sends the bare address without inventing an environment', async () => {
  const { router } = await renderRoute(`/p/${fx.project.slug}/schemas`)

  await screen.findByRole('heading', { name: 'Components', level: 1 })
  expect(router.state.location.search).toEqual({})
})
