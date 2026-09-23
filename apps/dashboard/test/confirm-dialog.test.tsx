import { useState } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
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
  it('shows a failed attempt inside the dialog, and lets it be tried again', async () => {
    render(
      <ConfirmDialog
        trigger={<Button>Delete</Button>}
        title="Delete this API key?"
        confirmLabel="Delete key"
        target="Production deploy key"
        error="This needs the owner role."
        onConfirm={vi.fn()}
        destructive
      />,
    )
    await open()
    const dialog = await screen.findByRole('dialog')
    // Announced, not merely printed: the person is looking at a modal that
    // covers whatever the page would otherwise have said.
    expect(within(dialog).getByRole('alert')).toHaveTextContent('This needs the owner role.')
    expect(within(dialog).getByRole('button', { name: 'Delete key' })).toBeEnabled()
  })

  it('renders no banner for an empty error string', () => {
    render(
      <ConfirmDialog open error="" title="t" target="x" confirmLabel="Do" onConfirm={() => {}} />,
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  // The button is armed by the target being on screen, and a target of spaces
  // is on screen and says nothing: a confirmation that names nothing is a
  // reflex, not a decision.
  it('will not confirm against a target that is only whitespace', () => {
    render(<ConfirmDialog open title="t" target="   " confirmLabel="Delete" onConfirm={() => {}} />)
    expect(screen.getByRole('button', { name: 'Delete' })).toBeDisabled()
  })

  it('names the exact thing being destroyed', async () => {
    renderDialog(vi.fn())
    await open()
    const dialog = await screen.findByRole('dialog')
    expect(dialog).toHaveTextContent('Production deploy key')
    expect(dialog).toHaveTextContent('Any deployment still using it will start getting 401s.')
    expect(screen.getByRole('button', { name: 'Delete key' })).toBeEnabled()
  })

  it('announces a description that arrives after the dialog is open', async () => {
    // A dialog that counts what it is about to destroy opens on "Counting…"
    // and swaps in the answer. A screen-reader user hears the description once,
    // when the dialog opens, and would never be told the decision information
    // had arrived — so the slot is a live region and every consumer gets it.
    const { rerender } = render(
      <ConfirmDialog
        open
        title="Delete staging?"
        description="Counting its documents and keys…"
        confirmLabel="Delete environment"
        target="Staging · staging"
        onConfirm={vi.fn()}
      />,
    )
    const region = within(screen.getByRole('dialog')).getByRole('status')
    expect(region).toHaveTextContent('Counting its documents and keys…')

    rerender(
      <ConfirmDialog
        open
        title="Delete staging?"
        description="Its 42 documents and 2 keys go with it."
        confirmLabel="Delete environment"
        target="Staging · staging"
        onConfirm={vi.fn()}
      />,
    )
    expect(region).toHaveTextContent('Its 42 documents and 2 keys go with it.')
    // And it is still what describes the dialog: the region is inside the
    // described element rather than beside it.
    expect(screen.getByRole('dialog')).toHaveAccessibleDescription(
      /Its 42 documents and 2 keys go with it\./,
    )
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

  /**
   * A dialog a parent owns is opened without Radix ever hearing about it, and
   * the screens that do this keep it mounted between attempts — so the guard
   * that stops a double-click has to be released by the dialog opening rather
   * than by the event that happened to open it.
   */
  it('confirms again when a parent-controlled dialog is reopened', async () => {
    const onConfirm = vi.fn()

    function Parent() {
      const [open, setOpen] = useState(false)
      return (
        <>
          <Button onClick={() => setOpen(true)}>Delete</Button>
          <ConfirmDialog
            open={open}
            onOpenChange={setOpen}
            title="Delete this API key?"
            confirmLabel="Delete key"
            target="Production deploy key"
            onConfirm={onConfirm}
            destructive
          />
        </>
      )
    }
    render(<Parent />)

    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete key' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onConfirm).toHaveBeenCalledTimes(1)

    // The second attempt: the same mounted dialog, opened by the parent again.
    await open()
    await userEvent.click(await screen.findByRole('button', { name: 'Delete key' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onConfirm).toHaveBeenCalledTimes(2)
  })
})
