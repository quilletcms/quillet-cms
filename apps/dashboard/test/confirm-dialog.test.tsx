import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { Button } from '@/components/ui/button'

function open() {
  return userEvent.click(screen.getByRole('button', { name: 'Delete' }))
}

function renderDialog(onConfirm: () => void | Promise<void>) {
  return render(
    <ConfirmDialog
      trigger={<Button>Delete</Button>}
      title="Delete this API key?"
      description="Any deployment still using it will start getting 401s."
      confirmLabel="Delete key"
      target="Production deploy key"
      onConfirm={onConfirm}
      destructive
    />,
  )
}

describe('ConfirmDialog', () => {
  it('names the exact thing being destroyed', async () => {
    renderDialog(vi.fn())
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Production deploy key')
    expect(dialog).toHaveTextContent('Any deployment still using it will start getting 401s.')
    expect(screen.getByRole('button', { name: 'Delete key' })).toBeEnabled()
  })

  it('closes without confirming when cancelled', async () => {
    const onConfirm = vi.fn()
    renderDialog(onConfirm)
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onConfirm).not.toHaveBeenCalled()
  })

  // Double-clicking a destructive button is how a duplicate delete happens.
  it('confirms once however many times the button is pressed', async () => {
    let release = () => {}
    const onConfirm = vi.fn(() => new Promise<void>((resolve) => (release = resolve)))
    renderDialog(onConfirm)
    await open()
    const confirm = await screen.findByRole('button', { name: 'Delete key' })
    await userEvent.click(confirm)
    expect(confirm).toBeDisabled()
    await userEvent.click(confirm)
    release()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onConfirm).toHaveBeenCalledTimes(1)
  })
})
