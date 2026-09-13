import { dispositionFor, isInline, nameForVariant, parseRange } from '../src/delivery/asset-headers'

describe('asset response headers', () => {
  it.each([
    ['bytes=0-99', 1000, { start: 0, end: 99 }],
    ['bytes=500-', 1000, { start: 500, end: 999 }],
    ['bytes=-100', 1000, { start: 900, end: 999 }],
    // A suffix longer than the object is the whole object, not a refusal.
    ['bytes=-5000', 1000, { start: 0, end: 999 }],
    ['bytes=0-5000', 1000, { start: 0, end: 999 }],
    ['bytes=1000-', 1000, 'unsatisfiable'],
    ['bytes=5-2', 1000, 'unsatisfiable'],
    ['bytes=-0', 1000, 'unsatisfiable'],
    // Nothing to serve and no byte to name: every range over an empty object is one.
    ['bytes=0-', 0, 'unsatisfiable'],
    ['bytes=0-1,5-9', 1000, null],
    ['items=0-1', 1000, null],
    ['bytes=-', 1000, null],
    [undefined, 1000, null],
  ])('parseRange(%p, %d) is %p', (header, size, expected) => {
    expect(parseRange(header as string | undefined, size as number)).toEqual(expected)
  })

  it.each([
    ['image/jpeg', 'hero.jpg', `inline; filename="hero.jpg"; filename*=UTF-8''hero.jpg`],
    [
      'application/pdf',
      'Prix été.pdf',
      `inline; filename="Prix t.pdf"; filename*=UTF-8''Prix%20%C3%A9t%C3%A9.pdf`,
    ],
    ['font/woff2', 'a"b.woff2', `attachment; filename="ab.woff2"; filename*=UTF-8''a%22b.woff2`],
    ['video/mp4', 'clip.mp4', `inline; filename="clip.mp4"; filename*=UTF-8''clip.mp4`],
    // Nothing survives the ASCII pass, so the fallback is a name rather than `filename=""`.
    ['image/png', '★', `inline; filename="file"; filename*=UTF-8''%E2%98%85`],
    // And an empty name falls back in *both* spellings: `filename*=UTF-8''`
    // names no file either, and a header that names nothing is worse than one
    // that names the fallback twice.
    ['image/png', '', `inline; filename="file"; filename*=UTF-8''file`],
    ['image/png', '   ', `inline; filename="file"; filename*=UTF-8''file`],
    // RFC 8187's ext-value may hold `attr-char` and percent escapes and nothing
    // else. `'` is the damaging one: it is the delimiter, so a strict parser
    // reading `filename*=UTF-8''it's.png` takes the name as `it` and whatever
    // follows as another parameter. `*`, `(` and `)` are not `attr-char`s
    // either, and `encodeURIComponent` leaves all four alone.
    [
      'image/png',
      "it's (a) *star*.png",
      `inline; filename="it's (a) *star*.png"; filename*=UTF-8''it%27s%20%28a%29%20%2Astar%2A.png`,
    ],
    // `!`, `-`, `.`, `_` and `~` *are* `attr-char`s, so they stay as they are.
    [
      'image/png',
      'a!b-c.d_e~f.png',
      `inline; filename="a!b-c.d_e~f.png"; filename*=UTF-8''a!b-c.d_e~f.png`,
    ],
  ])('dispositionFor(%s, %p)', (mime, name, expected) => {
    expect(dispositionFor(mime, name)).toBe(expected)
  })

  it.each([
    ['image/svg+xml', true],
    ['application/pdf', true],
    ['audio/mpeg', true],
    ['video/mp4', true],
    ['font/woff2', false],
    ['application/zip', false],
  ])('isInline(%s) is %s', (mime, expected) => expect(isInline(mime as string)).toBe(expected))

  /**
   * A variant is not the file that was uploaded, and the name it downloads
   * under has to say so: a `hero.png` served as WebP under `hero.png` is a file
   * every operating system opens with the wrong application.
   */
  it.each([
    ['hero.png', 'webp', 'hero.webp'],
    ['hero.png', 'jpeg', 'hero.jpg'],
    ['shot.jpeg', 'avif', 'shot.avif'],
    ['a.b.c.gif', 'png', 'a.b.c.png'],
    // Nothing to replace: the extension is added rather than a dot invented.
    ['untitled', 'webp', 'untitled.webp'],
  ])('nameForVariant(%p, %p) is %p', (name, format, expected) => {
    expect(nameForVariant(name as string, format as 'webp' | 'avif' | 'jpeg' | 'png')).toBe(
      expected,
    )
  })
})
