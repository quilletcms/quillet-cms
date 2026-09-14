import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { RichText } from '@/lib/preview/richtext'

describe('RichText', () => {
  it('draws the tags the API keeps', () => {
    const { container } = render(
      <RichText html="<h2>Title</h2><p>Some <strong>bold</strong> text.</p><ul><li>One</li></ul>" />,
    )
    expect(container.querySelector('h2')?.textContent).toBe('Title')
    expect(container.querySelector('strong')?.textContent).toBe('bold')
    expect(container.querySelector('li')?.textContent).toBe('One')
  })

  it('drops a tag the API strips, and keeps its text', () => {
    // The same bargain `sanitise.ts` strikes: the markup goes, the words stay.
    const { container } = render(<RichText html="<table><tr><td>Kept</td></tr></table>" />)
    expect(container.querySelector('table')).toBeNull()
    expect(container.textContent).toContain('Kept')
  })

  it('renders no script element, whatever it is handed', () => {
    const { container } = render(
      <RichText html={'<p>before</p><script>window.__pwned = true</script><p>after</p>'} />,
    )
    expect(container.querySelector('script')).toBeNull()
    expect(container.textContent).toContain('before')
    expect(container.textContent).toContain('after')
  })

  it('keeps no event handler attribute', () => {
    const { container } = render(<RichText html={'<p onclick="boom()">text</p>'} />)
    expect(container.querySelector('p')?.getAttribute('onclick')).toBeNull()
  })

  it('keeps a link on an allowed scheme and drops one on any other', () => {
    render(
      <>
        <RichText html={'<a href="https://example.com">safe</a>'} />
        <RichText html={'<a href="javascript:boom()">unsafe</a>'} />
      </>,
    )
    expect(screen.getByRole('link', { name: 'safe' })).toHaveAttribute(
      'href',
      'https://example.com',
    )
    // The words survive; the link does not.
    expect(screen.queryByRole('link', { name: 'unsafe' })).toBeNull()
    expect(screen.getByText('unsafe')).toBeInTheDocument()
  })

  it('is empty for empty input', () => {
    const { container } = render(<RichText html="" />)
    expect(container.textContent).toBe('')
  })

  // The three below mirror `apps/api/src/schemas/sanitise.ts` exactly, per the
  // coordinator's correction to this task's brief.

  it('drops a noscript element and its text along with it', () => {
    // `nonTextTags` in sanitise.ts is five tags, not two: script, style,
    // textarea, option and noscript all lose their text, not only their tag.
    const { container } = render(
      <RichText html={'<p>before</p><noscript>fallback text</noscript><p>after</p>'} />,
    )
    expect(container.querySelector('noscript')).toBeNull()
    expect(container.textContent).not.toContain('fallback text')
    expect(container.textContent).toContain('before')
    expect(container.textContent).toContain('after')
  })

  it('drops a relative href that is not rooted, a fragment or a query', () => {
    // `keepsThisSite` refuses a bare relative path because where it lands
    // depends on the URL the prose is rendered at, which is unknown here.
    const { container } = render(<RichText html={'<a href="../up">go up</a>'} />)
    const link = container.querySelector('a')
    expect(link).not.toBeNull()
    expect(link?.textContent).toBe('go up')
    expect(link?.getAttribute('href')).toBeNull()
  })

  it('keeps a rooted path and a fragment href', () => {
    render(
      <>
        <RichText html={'<a href="/local">local</a>'} />
        <RichText html={'<a href="#section">section</a>'} />
      </>,
    )
    expect(screen.getByRole('link', { name: 'local' })).toHaveAttribute('href', '/local')
    expect(screen.getByRole('link', { name: 'section' })).toHaveAttribute('href', '#section')
  })

  it('drops the two escapes sanitise.ts names by shape: protocol-relative and backslash-rooted', () => {
    // `keepsThisSite` refuses both explicitly — `//host` is a scheme-relative
    // address that still reaches another origin, and `/\host` is the same
    // trick some browsers accept because they treat `\` as `/`.
    render(
      <>
        <RichText html={'<a href="//evil.test">double slash</a>'} />
        <RichText html={'<a href="/\\evil.test">backslash</a>'} />
      </>,
    )
    expect(screen.getByText('double slash').closest('a')).not.toHaveAttribute('href')
    expect(screen.getByText('backslash').closest('a')).not.toHaveAttribute('href')
  })

  it('keeps the title on an anchor whose href is refused', () => {
    const { container } = render(
      <RichText html={'<a href="javascript:boom()" title="Note">text</a>'} />,
    )
    const link = container.querySelector('a')
    expect(link?.getAttribute('href')).toBeNull()
    expect(link?.getAttribute('title')).toBe('Note')
  })
})
