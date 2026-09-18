import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { VisibilityToggle, type AssetVisibility } from '@/components/media/visibility-toggle'

function Harness({ initial = 'public' as AssetVisibility }) {
  const [value, setValue] = useState<AssetVisibility>(initial)
  return <VisibilityToggle value={value} onChange={setValue} id="v" />
}

describe('VisibilityToggle', () => {
  it('reports the chosen visibility', async () => {
    render(<Harness />)
    const select = screen.getByLabelText('Visibility')
    expect(select).toHaveValue('public')
    await userEvent.selectOptions(select, 'private')
    expect(select).toHaveValue('private')
  })

  it('says what each choice means, where it is chosen', async () => {
    render(<Harness />)
    expect(screen.getByRole('status')).toHaveTextContent('Anyone with the link can open this file.')
    await userEvent.selectOptions(screen.getByLabelText('Visibility'), 'private')
    // What a private link actually is, both halves of it: it stops working,
    // and until it does whoever holds it can open the file.
    expect(screen.getByRole('status')).toHaveTextContent(
      'Opened through links that expire after a few hours. Anyone holding a link can open the ' +
        'file until it expires.',
    )
  })
})
