import { afterEach, describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MarkdownEditor } from '@/components/editor/markdown-editor'

const SOURCE = '# Title\n\n~~gone~~\n'

const wide = window.matchMedia

/** A window narrow enough that the two panes will not fit beside each other. */
function narrowWindow() {
  window.matchMedia = ((query: string) =>
    ({
      matches: query.includes('max-width: 1024px'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList) as typeof window.matchMedia
}

afterEach(() => {
  window.matchMedia = wide
})

describe('MarkdownEditor', () => {
  it('draws a picture the body names by path from the API, not from this page', () => {
    // A Markdown body stores `/d/v1/<slug>/assets/<id>` so it outlives the host
    // it was written on; the preview has to say which origin that path belongs
    // to, or the browser asks whatever origin the dashboard is served from.
    const path = '/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa'
    render(<MarkdownEditor value={`![A hero](${path})\n`} onChange={() => {}} />)

    const picture = screen.getAllByRole('img', { name: 'A hero' })[0]
    expect(picture).toHaveAttribute('src', `${window.location.origin}${path}`)
  })

  it('leaves a picture named by an absolute URL exactly where it points', () => {
    const url = 'https://cdn.example.com/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa'
    render(<MarkdownEditor value={`![A hero](${url})\n`} onChange={() => {}} />)
    expect(screen.getAllByRole('img', { name: 'A hero' })[0]).toHaveAttribute('src', url)
  })

  it('renders the source and its preview side by side', () => {
    render(<MarkdownEditor value={SOURCE} onChange={() => {}} />)

    // The preview is rendered Markdown, not escaped text: a `#` is a heading.
    expect(screen.getByRole('heading', { name: 'Title' })).toBeInTheDocument()
    // GitHub-flavoured, which is what the CLI and delivery assume.
    expect(screen.getByText('gone').tagName).toBe('DEL')
    // Nothing to choose between: both panes are on screen at once.
    expect(screen.queryByRole('tablist')).toBeNull()
  })

  it('collapses to tabs when the window is too narrow for two panes', async () => {
    narrowWindow()
    render(<MarkdownEditor value={SOURCE} onChange={() => {}} />)

    expect(screen.getByRole('tablist')).toBeInTheDocument()
    // Writing is what the screen is for, so that is the tab it opens on.
    expect(screen.getByRole('tab', { name: 'Write' })).toHaveAttribute('aria-selected', 'true')
    expect(screen.queryByRole('heading', { name: 'Title' })).toBeNull()

    await userEvent.click(screen.getByRole('tab', { name: 'Preview' }))
    expect(await screen.findByRole('heading', { name: 'Title' })).toBeInTheDocument()
  })

  it('previews what the site will render, not what the body says', () => {
    // The dashboard's preview and the SDK's renderMarkdown must agree, or a
    // `<script>` previews here and vanishes there — which is the worst way to
    // find out that the two pipelines were never the same one.
    render(
      <MarkdownEditor
        value={'# Title\n\n<script>alert(1)</script>\n\n*kept*\n'}
        onChange={() => {}}
      />,
    )
    const preview = screen.getByRole('region', { name: 'Preview' })

    expect(preview.querySelector('script')).toBeNull()
    expect(preview.textContent).not.toContain('alert(1)')
    // The default schema keeps ordinary Markdown: sanitising drops the raw
    // `<script>` tag, not the emphasis two lines below it.
    expect(preview.querySelector('em')).not.toBeNull()
  })
})
