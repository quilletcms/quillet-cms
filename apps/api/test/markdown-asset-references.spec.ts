import {
  assetUrlMatcher,
  collectMarkdownAssetReferences,
} from '../src/assets/markdown-asset-references'

const PREFIX = 'https://cdn.example.com/d/v1/acme/assets/'
const A = 'aaaaaaaaaaaaaaaaaaaaaaaaaa'
const B = 'bbbbbbbbbbbbbbbbbbbbbbbbbb'
const matcher = () => assetUrlMatcher(PREFIX)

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

  it('leaves a URL on another host or in another project alone — it is just a link', () => {
    expect(ids(`![a](https://elsewhere.example/d/v1/acme/assets/${A})`)).toEqual([])
    expect(ids(`![a](https://cdn.example.com/d/v1/other/assets/${A})`)).toEqual([])
    expect(ids(`![a](https://cdn.example.com/assets/${A})`)).toEqual([])
  })

  it('refuses a near miss rather than guessing', () => {
    // The grammar is 26 characters of [a-z2-7]; anything longer is a different
    // path, and a short one is not an id at all.
    expect(ids(`${PREFIX}${A}extra`)).toEqual([])
    expect(ids(`${PREFIX}${A.slice(0, 25)}`)).toEqual([])
    expect(ids(`${PREFIX}${A.toUpperCase()}`)).toEqual([])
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
