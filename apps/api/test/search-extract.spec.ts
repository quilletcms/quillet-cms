import { assetUrlMatcher } from '../src/assets/markdown-asset-references'
import { MAX_SECTIONS_PER_DOCUMENT, collapse, truncateBytes } from '../src/search/plain-text'
import { extractEntries } from '../src/search/extract'
import { extractJson } from '../src/search/extract/json'
import { extractMarkdown } from '../src/search/extract/markdown'

/**
 * The asset references this deployment recognises, built the way
 * `AssetUrls.matcherFor` builds them rather than spelled out again here: a
 * hand-copied pattern is one that drifts the day the real one gains a form.
 */
const ASSET_URLS = assetUrlMatcher(
  'https://cms.example.com/d/v1/acme/assets/',
  '/d/v1/acme/assets/',
)

describe('collapse and truncateBytes', () => {
  it('collapses every run of whitespace to one space and trims the ends', () => {
    expect(collapse('  a \n\n b\t\tc  ')).toBe('a b c')
  })

  it('cuts at the last whitespace before the byte limit', () => {
    expect(truncateBytes('alpha beta gamma', 12)).toBe('alpha beta')
  })

  it('counts UTF-8 bytes and never cuts a codepoint in half', () => {
    // Each `é` is two bytes, so twelve characters are twenty-four bytes.
    const text = 'ééé ééé ééé'
    const cut = truncateBytes(text, 9)
    expect(cut).toBe('ééé')
    expect(Buffer.byteLength(cut, 'utf8')).toBeLessThanOrEqual(9)
    expect(cut).not.toContain('�')
  })

  it('returns the text untouched when it fits', () => {
    expect(truncateBytes('short', 4096)).toBe('short')
  })
})

describe('extractMarkdown', () => {
  const page = [
    '# The page title',
    '',
    'An opening paragraph about publishing.',
    '',
    '## Promoting an environment',
    '',
    'Before a promotion the CMS compares the two environments.',
    '',
    '### The comparison',
    '',
    'It lists what would change.',
    '',
    '#### A detail',
    '',
    'Not a section of its own.',
    '',
    '## Promoting an environment',
    '',
    'The second one with the same heading.',
  ].join('\n')

  it('splits at h2 and h3, and at neither h1 nor h4', () => {
    const entries = extractMarkdown(page)
    expect(entries.map((entry) => entry.sectionId)).toEqual([
      '',
      'promoting-an-environment',
      'the-comparison',
      'promoting-an-environment-1',
    ])
    expect(entries[2].text).toContain('It lists what would change.')
    // An `h4` is not a boundary, so its heading and its body stay in the `h3`.
    expect(entries[2].text).toContain('A detail')
    expect(entries[2].text).toContain('Not a section of its own.')
  })

  it('puts the h1 and the lead paragraph in the document entry, with every section after it', () => {
    const [document] = extractMarkdown(page)
    expect(document).toMatchObject({ sectionId: '', heading: '' })
    expect(document.text).toContain('An opening paragraph about publishing.')
    // Every section's heading *and* body, so a query whose terms straddle two
    // of them matches the page (spec §4.1).
    expect(document.text).toContain('Promoting an environment')
    expect(document.text).toContain('It lists what would change.')
  })

  it('carries the heading text on the section entry', () => {
    const entries = extractMarkdown(page)
    expect(entries[1].heading).toBe('Promoting an environment')
    expect(entries[0].heading).toBe('')
  })

  it('keeps fenced code and inline code, and drops image alt text and raw html', () => {
    const md = [
      'Set `QUILLET_WEBHOOK_SECRET` before you start.',
      '',
      '```ts',
      'revalidateTag("quillet")',
      '```',
      '',
      '![a photograph of a lighthouse](https://cdn.example.com/a.png)',
      '',
      '<div data-secret="hidden">markup</div>',
    ].join('\n')
    const [document] = extractMarkdown(md)
    expect(document.text).toContain('QUILLET_WEBHOOK_SECRET')
    expect(document.text).toContain('revalidateTag("quillet")')
    expect(document.text).not.toContain('lighthouse')
    expect(document.text).not.toContain('markup')
    expect(document.text).not.toContain('data-secret')
  })

  it('reads a GFM table as its cells rather than as pipes and dashes', () => {
    const md = ['| Header | Other |', '| --- | --- |', '| cell | value |'].join('\n')
    const [document] = extractMarkdown(md)
    expect(document.text).toContain('Header')
    expect(document.text).toContain('value')
    expect(document.text).not.toContain('---')
    expect(document.text).not.toContain('|')
  })

  it('reads a link as its text rather than as its href', () => {
    const [document] = extractMarkdown('See [the guide](https://example.com/guide) for more.')
    expect(document.text).toContain('the guide')
    expect(document.text).not.toContain('https')
  })

  it('gives one entry to a document with no headings, and one to an empty one', () => {
    expect(extractMarkdown('Just a sentence.')).toEqual([
      { sectionId: '', heading: '', text: 'Just a sentence.' },
    ])
    expect(extractMarkdown('')).toEqual([{ sectionId: '', heading: '', text: '' }])
  })

  it('stops making section entries past the cap, and keeps their text in the document entry', () => {
    const many = Array.from(
      { length: MAX_SECTIONS_PER_DOCUMENT + 2 },
      (_, i) => `## Section ${i}\n\nBody of section ${i}.\n`,
    ).join('\n')
    const entries = extractMarkdown(many)
    // The document entry plus exactly the cap.
    expect(entries).toHaveLength(MAX_SECTIONS_PER_DOCUMENT + 1)
    expect(
      entries.some((entry) => entry.sectionId === `section-${MAX_SECTIONS_PER_DOCUMENT + 1}`),
    ).toBe(false)
    // Still findable, just not at its own anchor.
    expect(entries[0].text).toContain(`Body of section ${MAX_SECTIONS_PER_DOCUMENT + 1}`)
  })

  it('cuts a long section at a whitespace boundary rather than refusing it', () => {
    const body = 'word '.repeat(4000)
    const [document, section] = extractMarkdown(`## Long\n\n${body}`)
    expect(Buffer.byteLength(section.text, 'utf8')).toBeLessThanOrEqual(8192)
    expect(Buffer.byteLength(document.text, 'utf8')).toBeLessThanOrEqual(32768)
    expect(section.text.endsWith('word')).toBe(true)
  })
})

describe('extractJson', () => {
  it('joins every string leaf in document order', () => {
    expect(extractJson({ a: 'one', b: ['two', { c: 'three' }] }, null)).toBe('one two three')
  })

  it('skips a $ref or $asset object whole', () => {
    const body = {
      intro: 'kept',
      hero: { $ref: 'components/hero' },
      image: { $asset: 'aaaaaaaaaaaaaaaaaaaaaaaaaa', alt: 'also dropped' },
      outro: 'kept too',
    }
    expect(extractJson(body, null)).toBe('kept kept too')
  })

  it('drops an asset URL and a 24-character hex id', () => {
    const body = {
      url: 'https://cms.example.com/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa',
      id: '65f0a1b2c3d4e5f60718293a',
      text: 'kept',
    }
    expect(extractJson(body, ASSET_URLS)).toBe('kept')
  })

  it('drops the origin-less form of one too, and keeps a foreign URL that ends with it', () => {
    // The anchored test asks whether the leaf *is* a reference. The boundary
    // the relative form carries is a look-behind, so `^…$` still answers for a
    // leaf that is nothing but the path — and still refuses another host's.
    expect(extractJson({ url: '/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa' }, ASSET_URLS)).toBe(
      '',
    )
    expect(
      extractJson({ url: '/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa?w=640' }, ASSET_URLS),
    ).toBe('')
    expect(
      extractJson(
        { url: 'https://other.example/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa' },
        ASSET_URLS,
      ),
    ).toBe('https://other.example/d/v1/acme/assets/aaaaaaaaaaaaaaaaaaaaaaaaaa')
  })

  it('stops at the depth cap and at the leaf cap', () => {
    let deep: unknown = 'too deep to reach'
    for (let i = 0; i < 40; i++) deep = { nested: deep }
    expect(extractJson(deep, null)).toBe('')

    const wide = { items: Array.from({ length: 3000 }, (_, i) => `leaf${i}`) }
    const extracted = extractJson(wide, null)
    expect(extracted).toContain('leaf0')
    expect(extracted).not.toContain('leaf2999')
  })
})

describe('extractEntries', () => {
  it('gives a json document one entry with no heading and no anchor', () => {
    expect(extractEntries('json', { title: 'Settings', body: 'A value' }, null)).toEqual([
      { sectionId: '', heading: '', text: 'Settings A value' },
    ])
  })

  it('gives a text document one entry, parsing nothing', () => {
    expect(extractEntries('text', '# not a heading\n\njust   text', null)).toEqual([
      { sectionId: '', heading: '', text: '# not a heading just text' },
    ])
  })

  it('gives a md document its sections', () => {
    const entries = extractEntries('md', '## One\n\nBody.', null)
    expect(entries.map((entry) => entry.sectionId)).toEqual(['', 'one'])
  })
})
