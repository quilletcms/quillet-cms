import { describe, expect, it } from 'vitest'
import { screen, waitFor } from '@testing-library/react'
import { render } from '@testing-library/react'
import { PreviewFrame } from '@/lib/preview/frame'

describe('PreviewFrame', () => {
  it('is a labelled frame that cannot run script', () => {
    render(<PreviewFrame width="desktop">{null}</PreviewFrame>)
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement
    // The security decision of design §5.4, asserted rather than assumed: a
    // regression here is silent, and it is what lets an unsanitised draft be
    // drawn at all.
    expect(frame.getAttribute('sandbox')).toBe('allow-same-origin')
    expect(frame.getAttribute('sandbox')).not.toContain('allow-scripts')
  })

  it('portals its children into the frame', async () => {
    render(
      <PreviewFrame width="desktop">
        <p>Inside</p>
      </PreviewFrame>,
    )
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement
    await waitFor(() => {
      expect(frame.contentDocument?.body.textContent).toContain('Inside')
    })
  })

  it('narrows the frame for a phone', () => {
    render(<PreviewFrame width="phone">{null}</PreviewFrame>)
    const frame = screen.getByTitle('Preview') as HTMLIFrameElement
    expect(frame.style.width).toBe('390px')
  })
})
