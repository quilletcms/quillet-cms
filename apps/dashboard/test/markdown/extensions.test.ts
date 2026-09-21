import { describe, expect, it } from 'vitest'
import { MARKDOWN_EXTENSIONS } from '@/lib/markdown/extensions'

/** The Link extension as it is configured, read back off the list the editor mounts. */
function linkOptions(): {
  autolink: boolean
  isAllowedUri: (url: string, ctx: unknown) => boolean
} {
  const link = MARKDOWN_EXTENSIONS.find((extension) => extension.name === 'link')
  expect(link, 'the extension list has no `link`').toBeDefined()
  return link!.options as ReturnType<typeof linkOptions>
}

describe('the link extension', () => {
  /**
   * `protocols` is **additive** in `@tiptap/extension-link`: naming four there
   * registers them with linkify beside every default one rather than instead
   * of them, so the list that looked like an allow-list allowed everything.
   * `isAllowedUri` is the guard that refuses, and this is what it refuses.
   */
  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'ftp://example.com/x',
  ])('refuses %s', (url) => {
    expect(linkOptions().isAllowedUri(url, {})).toBe(false)
  })

  it.each([
    'https://example.com/a',
    'http://example.com/a',
    'mailto:ada@example.com',
    'tel:+441234567890',
    '#section',
    '/guides/intro',
    './sibling',
    '../parent',
  ])('keeps %s', (url) => {
    expect(linkOptions().isAllowedUri(url, {})).toBe(true)
  })

  it('does not turn a bare URL into a link on its own', () => {
    // The parser beside it is `linkify: false`, so a bare URL in a stored body
    // is text. An editor that autolinked one would write a body the round trip
    // does not agree with, and the document would change by being opened.
    expect(linkOptions().autolink).toBe(false)
  })
})
