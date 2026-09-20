import { describe, expect, it, vi } from 'vitest'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { HttpResponse, http } from 'msw'
import { fx } from '../msw/fixtures'
import { renderRoute } from '../render'
import { server } from '../msw/server'

/** jsdom has no clipboard at all, so this stands in for it and reads it back. */
function stubClipboard() {
  const writeText = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined)
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
  return writeText
}

async function createOne() {
  await renderRoute('/p/acme/settings/webhooks')
  await userEvent.click(await screen.findByRole('button', { name: 'New webhook' }))
  const dialog = screen.getByRole('dialog')
  await userEvent.type(within(dialog).getByLabelText('Name'), 'Docs revalidation')
  await userEvent.type(within(dialog).getByLabelText('URL'), 'https://docs.example.com/ok')
  await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Published' }))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Create webhook' }))
  return dialog
}

describe('the webhook secret', () => {
  it('is shown once, with the sentence that says rotating is the way back', async () => {
    const dialog = await createOne()
    expect(await within(dialog).findByDisplayValue(/^whsec_/)).toBeInTheDocument()
    expect(within(dialog).getByRole('status')).toHaveTextContent(
      'Copy this secret now. It is shown once and cannot be retrieved again — rotate the webhook for a new one if you lose it.',
    )
  })

  it('copies it, and says so', async () => {
    const writeText = stubClipboard()
    const dialog = await createOne()
    await within(dialog).findByDisplayValue(/^whsec_/)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^whsec_/))
    expect(await within(dialog).findByRole('button', { name: 'Copied' })).toBeInTheDocument()
  })

  it("shows the server's own verification snippet, open, and copies that too", async () => {
    const writeText = stubClipboard()
    const dialog = await createOne()
    await within(dialog).findByDisplayValue(/^whsec_/)
    const details = within(dialog).getByText('How to verify a delivery').closest('details')!
    expect(details.open).toBe(true)
    expect(
      within(dialog).getByText(
        'Verify every request before acting on it, and reject any whose timestamp is more than five minutes old.',
      ),
    ).toBeInTheDocument()
    // The one the server tested, not a copy of it in this repository.
    expect(details.querySelector('pre')).toHaveTextContent('verifyQuilletSignature')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Copy snippet' }))
    expect(writeText).toHaveBeenCalledWith(fx.verifySnippet)
  })

  it('cannot be dismissed by anything but the button that says what leaving means', async () => {
    const dialog = await createOne()
    await within(dialog).findByDisplayValue(/^whsec_/)
    await userEvent.keyboard('{Escape}')
    expect(screen.getByRole('dialog')).toBeInTheDocument()
    expect(within(dialog).queryByRole('button', { name: 'Close' })).toBeNull()
    await userEvent.click(within(dialog).getByRole('button', { name: 'I have copied the secret' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it("keeps showing a key's own sentence, with no snippet", async () => {
    await renderRoute('/p/acme/settings/keys')
    await userEvent.click(await screen.findByRole('button', { name: 'New key' }))
    await userEvent.type(screen.getByLabelText('Name'), 'Website')
    // `content:read` is already ticked — a new key starts as the least a key
    // can be allowed to do — so a click here would clear it and the form would
    // refuse itself instead of minting anything.
    await userEvent.click(screen.getByRole('button', { name: 'Create key' }))
    await screen.findByDisplayValue('qs_once')
    expect(screen.getByRole('status')).toHaveTextContent(/revoke the key/)
    expect(screen.queryByText('How to verify a delivery')).toBeNull()
  })
})

describe('rotating a webhook secret', () => {
  async function openRotate() {
    await renderRoute('/p/acme/settings/webhooks')
    await userEvent.click(await screen.findByRole('button', { name: 'Actions for Marketing site' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rotate secret' }))
    return screen.findByRole('dialog')
  }

  it('names the webhook and says what the next 24 hours look like', async () => {
    const dialog = await openRotate()
    expect(dialog).toHaveTextContent('Rotate the secret for “Marketing site”?')
    expect(dialog).toHaveTextContent(
      'The current secret keeps working for 24 hours, then only the new one does. Rotating again within that time replaces the old one at once.',
    )
    expect(within(dialog).getByRole('button', { name: 'Rotate secret' })).toBeInTheDocument()
  })

  it('becomes the reveal, with the new secret and the snippet', async () => {
    const dialog = await openRotate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotate secret' }))
    expect(await screen.findByDisplayValue(/^whsec_/)).toBeInTheDocument()
    expect(screen.getByText('How to verify a delivery')).toBeInTheDocument()
  })

  it('says inside the dialog when the rotate failed, and stays open', async () => {
    server.use(
      http.post('/api/v1/projects/:project/webhooks/:id/rotate-secret', () =>
        HttpResponse.json(
          { error: 'internal', message: 'The secret store is unreachable.' },
          { status: 500 },
        ),
      ),
    )
    const dialog = await openRotate()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotate secret' }))
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'The secret store is unreachable.',
    )
    expect(screen.getByRole('dialog')).toBeInTheDocument()
  })
})
