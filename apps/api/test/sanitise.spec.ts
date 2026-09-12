import { sanitiseAt, sanitiseRichText } from '../src/schemas/sanitise'

describe('sanitiseRichText', () => {
  it('keeps every tag the allow-list names', () => {
    const html =
      '<h2>Spring</h2><p><strong>20%</strong> <em>off</em> <u>all</u> <s>most</s></p>' +
      '<ul><li>One</li></ul><ol><li>Two</li></ol><blockquote>Quoted</blockquote>' +
      '<pre><code>npm i</code></pre><hr /><p>Line<br />break</p>'
    // Idempotent on its own output, which is the property that matters: the
    // exact self-closing spelling is the library's and is pinned by the
    // round trip rather than asserted by hand.
    expect(sanitiseRichText(sanitiseRichText(html))).toBe(sanitiseRichText(html))
    for (const tag of ['h2', 'strong', 'em', 'u', 's', 'ul', 'li', 'blockquote', 'pre', 'code']) {
      expect(sanitiseRichText(html)).toContain(`<${tag}>`)
    }
  })

  it('drops scripts, handlers, styles and every tag outside the list', () => {
    expect(sanitiseRichText('<p onclick="steal()">Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<script>steal()</script><p>Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<p style="color:red" class="x" id="y">Hi</p>')).toBe('<p>Hi</p>')
    expect(sanitiseRichText('<img src="x.png"><iframe src="x"></iframe><p>Hi</p>')).toBe(
      '<p>Hi</p>',
    )
    expect(sanitiseRichText('<svg><use href="#x"/></svg><p>Hi</p>')).toBe('<p>Hi</p>')
    // Text survives a tag that does not: the words are the author's.
    expect(sanitiseRichText('<div><span>Plain</span></div>')).toBe('Plain')
  })

  it('keeps a link’s href and title, and only the four schemes', () => {
    expect(sanitiseRichText('<a href="https://example.test" title="Shop">Shop</a>')).toBe(
      '<a href="https://example.test" title="Shop">Shop</a>',
    )
    expect(sanitiseRichText('<a href="mailto:hi@example.test">Mail</a>')).toBe(
      '<a href="mailto:hi@example.test">Mail</a>',
    )
    expect(sanitiseRichText('<a href="tel:+15551234">Call</a>')).toBe(
      '<a href="tel:+15551234">Call</a>',
    )
    expect(sanitiseRichText('<a href="javascript:steal()">Go</a>')).toBe('<a>Go</a>')
    expect(sanitiseRichText('<a href="data:text/html,x">Go</a>')).toBe('<a>Go</a>')
    expect(sanitiseRichText('<a href="/local" target="_blank" rel="x">Go</a>')).toBe('<a>Go</a>')
  })

  it('is idempotent, which is what makes a pull after a push converge', () => {
    const once = sanitiseRichText('<p onclick="x"><script>y</script>Hi<img src="z"></p>')
    expect(sanitiseRichText(once)).toBe(once)
  })
})

describe('sanitiseAt', () => {
  it('rewrites only the paths the schema marked, wildcards included', () => {
    expect(
      sanitiseAt(
        {
          headline: '<script>x</script>Plain',
          body: '<p onclick="x">Rich</p>',
          sections: [{ prose: '<p onclick="x">One</p>' }, { prose: '<p>Two</p>' }],
        },
        ['body', 'sections.*.prose'],
      ),
    ).toEqual({
      headline: '<script>x</script>Plain',
      body: '<p>Rich</p>',
      sections: [{ prose: '<p>One</p>' }, { prose: '<p>Two</p>' }],
    })
  })

  it('returns the very same object when nothing changed', () => {
    const body = { body: '<p>Clean</p>' }
    expect(sanitiseAt(body, ['body'])).toBe(body)
    expect(sanitiseAt(body, [])).toBe(body)
  })

  it('leaves a non-string where a rich text field is not one', () => {
    // ajv's business, a step later (§8.2) — rewriting it here would hide it.
    expect(sanitiseAt({ body: 42 }, ['body'])).toEqual({ body: 42 })
  })

  it('keeps a literal __proto__ field as data', () => {
    const body = JSON.parse('{"__proto__":{"x":1},"body":"<p onclick=\\"x\\">Hi</p>"}') as object
    const clean = sanitiseAt(body, ['body']) as Record<string, unknown>
    expect(Object.hasOwn(clean, '__proto__')).toBe(true)
    expect(clean.body).toBe('<p>Hi</p>')
  })
})
