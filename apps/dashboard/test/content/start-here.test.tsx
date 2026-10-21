import { describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { fx } from '../msw/fixtures'
import { renderWithRouter } from '../render'
import { StartHere } from '@/components/content/start-here'

describe('Start here', () => {
  it('opens the new-page dialog from its card', async () => {
    await renderWithRouter(
      <StartHere project={fx.project} env={fx.environments[0].key} urlEnv={undefined} isOwner />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'New page' }))
    expect(await screen.findByRole('dialog', { name: 'New page' })).toBeInTheDocument()
  })
})
