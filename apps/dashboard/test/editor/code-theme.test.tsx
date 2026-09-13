import { afterEach, describe, expect, it } from 'vitest'
import { render } from '@testing-library/react'
import { EditorView } from '@codemirror/view'
import { JsonEditor } from '@/components/editor/json-editor'
import { MarkdownEditor } from '@/components/editor/markdown-editor'
import { CodeSurface } from '@/components/schema-form/code-surface'

/**
 * Every stylesheet CodeMirror has injected into this document.
 *
 * The themes are style modules rather than markup: nothing about them can be
 * read off an element in jsdom, which has no cascade to resolve `var()` through
 * and no layout to paint. What *can* be read is which rules were installed, and
 * that is the whole of the fault this file guards — the dashboard used to
 * install a light surface and no colours, and let a brace take the page's own
 * text colour.
 */
function injectedCss(): string {
  return [...document.querySelectorAll('style')].map((style) => style.textContent ?? '').join('\n')
}

/** The class `@uiw/react-codemirror` names its wrapper after the theme with. */
function themeWrapper(container: HTMLElement): string {
  const editor = container.querySelector('.cm-editor')
  return editor?.parentElement?.className ?? ''
}

const wiring = { id: 'code', 'aria-describedby': undefined, 'aria-invalid': undefined }

afterEach(() => {
  document.documentElement.classList.remove('dark')
})

describe('the code editors', () => {
  it.each([
    ['JSON', () => <JsonEditor value={'{"a": 1}'} onChange={() => {}} onValidity={() => {}} />],
    ['Markdown', () => <MarkdownEditor value={'# Hi'} onChange={() => {}} />],
    [
      'a code field',
      () => (
        <CodeSurface
          value={'const a = 1'}
          onChange={() => {}}
          label="Body"
          required={false}
          wiring={wiring}
          grammar={null}
        />
      ),
    ],
  ])('refuses the packaged light theme (%s)', (_name, mount) => {
    const { container } = render(mount())

    // `cm-theme-light` is the wrapper the package names when it installs the
    // theme that paints a white surface and leaves the text to inherit. The
    // dashboard's own theme is passed as an extension instead, which is what
    // `none` means here.
    expect(themeWrapper(container)).toContain('cm-theme-none')
    expect(themeWrapper(container)).not.toContain('cm-theme-light')
  })

  it('paints its surface and its syntax out of the palette', () => {
    render(<JsonEditor value={'{"a": 1}'} onChange={() => {}} onValidity={() => {}} />)
    const css = injectedCss()

    // The surface, so the editor is the same colour as the page it is on...
    expect(css).toContain('background-color: var(--background)')
    // ...and a colour for every token that has one, so none of them falls back
    // to whatever the page's text colour happens to be.
    expect(css).toContain('var(--code-string)')
    expect(css).toContain('var(--code-number)')
    expect(css).toContain('var(--code-keyword)')
    expect(css).toContain('var(--code-property)')
    // Never a hard-coded white, which is what made the dark theme unreadable.
    expect(css).not.toContain('backgroundColor: "#fff"')
  })

  it('tells CodeMirror which way round the theme is', () => {
    // `EditorView.darkTheme` is not about our colours — it is the flag
    // `@codemirror/lint` writes its tooltip against, and a light tooltip over a
    // dark dashboard is the same bug in a smaller box.
    document.documentElement.classList.add('dark')
    const { container } = render(
      <JsonEditor value={'{"a": 1}'} onChange={() => {}} onValidity={() => {}} />,
    )
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
    expect(view?.state.facet(EditorView.darkTheme)).toBe(true)
  })

  it('is light while the document is', () => {
    const { container } = render(
      <JsonEditor value={'{"a": 1}'} onChange={() => {}} onValidity={() => {}} />,
    )
    const view = EditorView.findFromDOM(container.querySelector('.cm-editor') as HTMLElement)
    expect(view?.state.facet(EditorView.darkTheme)).toBe(false)
  })
})
