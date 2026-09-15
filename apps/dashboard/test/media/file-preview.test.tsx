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
})

describe('TypeGlyph', () => {
  it('shows the extension a file will be stored under', () => {
    render(<TypeGlyph mime="application/pdf" name="terms.pdf" />)
    expect(screen.getByText('PDF')).toBeInTheDocument()
  })
})
