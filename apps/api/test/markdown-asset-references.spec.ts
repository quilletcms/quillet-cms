import { AssetUrls } from '../src/assets/asset-urls'
import type { AssetSigner } from '../src/assets/asset-signer'
import type { ConfigService } from '../src/config/config.module'
import {
  assetUrlMatcher,
  collectMarkdownAssetReferences,
} from '../src/assets/markdown-asset-references'

const PREFIX = 'https://cdn.example.com/d/v1/acme/assets/'
/** The origin-less form a picker writes today, and the half `urlOf` shares. */
const PATH = '/d/v1/acme/assets/'
const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbb'
const matcher = () => assetUrlMatcher(PREFIX, PATH)

const ids = (body: string) => collectMarkdownAssetReferences(body, matcher()).map((r) => r.id)

describe('assets named by a Markdown body', () => {
  it('finds an image, a link and a bare mention of this deployment’s URL', () => {
    expect(
      ids(`![a](${PREFIX}${A})\n\n[b](${PREFIX}${B})\n\nOr just ${PREFIX}${A} on its own.\n`),
    ).toEqual([A, B])
  })

  it('finds the signed form too, and the query is not part of the id', () => {
    expect(ids(`![a](${PREFIX}${A}?exp=1789204445&sig=deadbeef)\n`)).toEqual([A])
    expect(ids(`![a](${PREFIX}${A}?w=640)\n`)).toEqual([A])
  })

  it('deduplicates, keeping walk order', () => {
    expect(ids(`![a](${PREFIX}${B}) ![b](${PREFIX}${A}) ![c](${PREFIX}${B})`)).toEqual([B, A])
  })

  it('finds the origin-less path the editor writes, in every place a body puts one', () => {
    expect(ids(`![a](${PATH}${A})\n\n[b](${PATH}${B})\n`)).toEqual([A, B])
    // At the very start of the body, and on a line of its own.
    expect(ids(`${PATH}${A}`)).toEqual([A])
    expect(ids(`See\n${PATH}${A}\n`)).toEqual([A])
    // With a query, exactly as the absolute form takes one.
    expect(ids(`![a](${PATH}${A}?w=640)`)).toEqual([A])
  })

  it('counts the two forms of one file once', () => {
    expect(ids(`![a](${PATH}${A}) ![b](${PREFIX}${A})`)).toEqual([A])
  })

  it('refuses the path where it is the tail of somebody else’s URL', () => {
    // The whole point of the boundary: `https://other.example/d/v1/acme/assets/<id>`
    // *ends* with the relative form, and it is another host's picture.
    expect(ids(`![a](https://other.example${PATH}${A})`)).toEqual([])
    expect(ids(`![a](//other.example${PATH}${A})`)).toEqual([])
    expect(ids(`![a](http://localhost:3000${PATH}${A})`)).toEqual([])
    // A path that merely ends with ours is not ours either.
    expect(ids(`![a](/proxy${PATH}${A})`)).toEqual([])
  })

  it('takes it after the characters a body actually puts before one', () => {
    // Start of string, whitespace, `(`, `"`, `'`, `<`, `=` — and nothing else.
    for (const before of ['', ' ', '\n', '\t', '(', '"', "'", '<', '=']) {
      expect(ids(`${before}${PATH}${A}`)).toEqual([A])
    }
    for (const before of ['x', '.', '-', ':', '/']) {
      expect(ids(`${before}${PATH}${A}`)).toEqual([])
    }
  })

  it('leaves a URL on another host or in another project alone — it is just a link', () => {
    expect(ids(`![a](https://elsewhere.example/d/v1/acme/assets/${A})`)).toEqual([])
    expect(ids(`![a](https://cdn.example.com/d/v1/other/assets/${A})`)).toEqual([])
    expect(ids(`![a](https://cdn.example.com/assets/${A})`)).toEqual([])
    expect(ids(`![a](/d/v1/other/assets/${A})`)).toEqual([])
  })

  it('refuses a near miss rather than guessing', () => {
    // The grammar is 26 characters of [a-z2-7]; anything longer is a different
    // path, and a short one is not an id at all.
    expect(ids(`${PREFIX}${A}extra`)).toEqual([])
    expect(ids(`${PREFIX}${A.slice(0, 25)}`)).toEqual([])
    expect(ids(`${PREFIX}${A.toUpperCase()}`)).toEqual([])
    expect(ids(`${PATH}${A}extra`)).toEqual([])
    expect(ids(`${PATH}${A.slice(0, 25)}`)).toEqual([])
  })

  it('reports the body as a whole, which the 422 keys as `content`', () => {
    // A Markdown body has no paths: it is one string, and `referenceField('')`
    // is the field the editor shows a refusal under.
    expect(collectMarkdownAssetReferences(`![a](${PREFIX}${A})`, matcher())[0]).toMatchObject({
      path: '',
      segments: [],
      id: A,
    })
  })

  it('answers nothing for a body that is not a string', () => {
    expect(collectMarkdownAssetReferences({ hero: { $asset: A } }, matcher())).toEqual([])
    expect(collectMarkdownAssetReferences(null, matcher())).toEqual([])
  })
})

/**
 * The memo in `AssetUrls.matcherFor`, which exists so a `sync/bulk` of two
 * hundred documents compiles one pattern rather than two hundred.
 */
describe('the matcher a project gets', () => {
  const urls = () =>
    new AssetUrls(
      {
        get: () => ({ baseUrl: 'https://cdn.example.com', assets: { publicUrl: null } }),
      } as unknown as ConfigService,
      {} as AssetSigner,
    )

  it('accepts both the URL it emits and the origin-less half of it', () => {
    // Built from `urlOf` and from `pathOf`, so neither half can be spelled a
    // second time by different hands.
    const found = collectMarkdownAssetReferences(
      `![a](${PREFIX}${A}) ![b](${PATH}${B})`,
      urls().matcherFor('acme'),
    )
    expect(found.map((reference) => reference.id)).toEqual([A, B])
  })

  it('answers the same pattern for the same project', () => {
    const subject = urls()
    expect(subject.matcherFor('acme').source).toBe(subject.matcherFor('acme').source)
    expect(subject.matcherFor('acme').source).not.toBe(subject.matcherFor('other').source)
  })

  it('never hands two callers the same object, so no `lastIndex` is shared', () => {
    // `matchAll` clones before it walks; `exec` and `test` do not. A shared
    // `/g` pattern would leave a cursor in the middle of itself, and the next
    // body would be walked from wherever the one before it stopped.
    const subject = urls()
    const first = subject.matcherFor('acme')
    const second = subject.matcherFor('acme')
    expect(first).not.toBe(second)

    first.exec(`${PREFIX}${A}`)
    expect(first.lastIndex).toBeGreaterThan(0)
    expect(subject.matcherFor('acme').lastIndex).toBe(0)
  })
})
