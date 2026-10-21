import { act, screen, waitFor, within } from '@testing-library/react'
import { expect } from 'vitest'

/**
 * The editor's status pill, found by the word on it, within the page bar the
 * breadcrumb opens. The focusable span around the word is the tooltip's
 * trigger.
 */
export function statusPill(): HTMLElement {
  const bar = screen.getByRole('navigation', { name: 'Breadcrumb' }).parentElement!
  const word = within(bar).getByText(/^(Draft|Published|Changed since published)$/)
  return word.closest('[tabindex]') as HTMLElement
}

/**
 * Asserts what the pill's tooltip says — the version, which used to be a `v4`
 * on the bar and is in the tooltip now (spec §5.3).
 *
 * Focused rather than hovered: the tab stop is what keeps the version
 * reachable without a pointer, so it is what a test should lean on. Waited
 * for, because the tooltip follows the document as a save or a publish lands.
 */
export async function expectBarVersion(text: string): Promise<void> {
  const pill = statusPill()
  act(() => pill.focus())
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text))
}
