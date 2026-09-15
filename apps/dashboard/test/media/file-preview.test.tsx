import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { TypeGlyph } from '@/components/media/asset-tile'
import { useFilePreview } from '@/components/media/use-file-preview'

function Preview({ file }: { file: File }) {
  const url = useFilePreview(file)
  return url === null ? <span>no preview</span> : <img src={url} alt="" data-testid="preview" />
}

describe('useFilePreview', () => {
  it('makes an object URL for an image and revokes it on unmount', () => {
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:made')
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const png = new File([new Uint8Array(1)], 'hero.png', { type: 'image/png' })

    const view = render(<Preview file={png} />)
    expect(screen.getByTestId('preview')).toHaveAttribute('src', 'blob:made')
    expect(create).toHaveBeenCalledTimes(1)

    view.unmount()
    expect(revoke).toHaveBeenCalledWith('blob:made')
  })

  it('makes none for a file that is not an image', () => {
    const create = vi.spyOn(URL, 'createObjectURL')
    const pdf = new File([new Uint8Array(1)], 'terms.pdf', { type: 'application/pdf' })
    render(<Preview file={pdf} />)
    expect(screen.getByText('no preview')).toBeInTheDocument()
    expect(create).not.toHaveBeenCalled()
  })

  // The app renders under <StrictMode> (src/main.tsx), which double-invokes
  // effects — mount, cleanup, remount — in development. A version of this
  // hook that minted the URL in `useMemo` and revoked it from a separate
  // effect handed the page the *first* of the two URLs StrictMode creates,
  // after that one had already been revoked: a broken image, and a leaked
  // second blob for the life of the tab. Creating and revoking in the same
  // effect invocation is what this test is pinning down.
  it('never hands the page a URL that has already been revoked, under StrictMode', () => {
    let made = 0
    vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:made-${++made}`)
    const revoked: string[] = []
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revoked.push(url)
    })
    const png = new File([new Uint8Array(1)], 'hero.png', { type: 'image/png' })

    render(
      <StrictMode>
        <Preview file={png} />
      </StrictMode>,
    )

    const src = screen.getByTestId('preview').getAttribute('src')
    expect(src).not.toBeNull()
    expect(revoked).not.toContain(src)
  })
})

describe('TypeGlyph', () => {
  it('shows the extension a file will be stored under', () => {
    render(<TypeGlyph mime="application/pdf" name="terms.pdf" />)
    expect(screen.getByText('PDF')).toBeInTheDocument()
  })
})
