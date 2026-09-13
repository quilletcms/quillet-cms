import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { looksLikeSvg } from '../src/assets/sniff'
import { scanSvg } from '../src/assets/svg-scanner'

const fixture = (name: string) => readFileSync(join(__dirname, 'fixtures/assets', name), 'utf8')

describe('the SVG scanner', () => {
  it.each([
    ['clean.svg', fixture('clean.svg')],
    [
      'a local use',
      '<svg xmlns="http://www.w3.org/2000/svg"><defs><g id="a"/></defs><use href="#a"/></svg>',
    ],
    [
      'an inline data image',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/png;base64,iVBORw0KGgo="/></svg>',
    ],
    [
      'an xlink to a fragment',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"><use xlink:href="#a"/></svg>',
    ],
    [
      'inline styles',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>.a{fill:red}</style><rect class="a"/></svg>',
    ],
    ['whitespace around the equals', '<svg><use href = "#a"/></svg>'],
    ['whitespace before the equals', '<svg><use href ="#a"/></svg>'],
    ['whitespace after the equals', '<svg><use href= "#a"/></svg>'],
    ['a local paint server', '<svg><rect fill="url(#grad)"/></svg>'],
    ['a quoted local paint server', "<svg><style>rect{fill:url('#grad')}</style></svg>"],
    ['a spaced local paint server', '<svg><style>rect{fill:url( #grad )}</style></svg>'],
    [
      'an inline data image in a stylesheet',
      '<svg><style>rect{fill:url(data:image/png;base64,iVBORw0KGgo=)}</style></svg>',
    ],
    [
      'an animation of something that is not a handler',
      '<svg><animate attributeName="x" to="1"/></svg>',
    ],
    [
      'a legacy SVG 1.1 doctype',
      '<!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg/>',
    ],
    [
      'an attribute that merely ends in href',
      '<svg><rect data-href="https://evil.example/x"/></svg>',
    ],
    [
      'a stylesheet with no escape in it',
      '<svg><style>.a{fill:#36c;font-family:"DejaVu Sans"}</style></svg>',
    ],
    // The three files the blanket backslash rule used to refuse. A CSS escape
    // is ordinary in an export; what matters is what it spells once decoded.
    ['an icon-font glyph escape', '<svg><style>.icon-a:before{content:"\\e901"}</style></svg>'],
    ['a typographic content escape', '<svg><style>.a:after{content:"\\2014"}</style></svg>'],
    [
      'an escaped space in a font family',
      '<svg><style>.a{font-family:"Font Awesome\\ 5 Free"}</style></svg>',
    ],
    [
      'an escape in a presentation attribute that spells nothing',
      '<svg><rect fill="\\23 36c"/></svg>',
    ],
    // Text content is displayed, never interpreted, so the references in it
    // are left alone: decoding them would refuse a drawing of a code snippet.
    ['markup shown as text', '<svg><text>&lt;script&gt;alert(1)&lt;/script&gt;</text></svg>'],
    ['an ampersand in an attribute value', '<svg><desc>x</desc><rect id="a&amp;b"/></svg>'],
  ])('accepts %s', (_, text) => {
    expect(scanSvg(text)).toBeNull()
  })

  it.each([
    ['a script element', fixture('scripted.svg'), 'script'],
    ['SCRIPT in any case', '<svg><SCRIPT>1</SCRIPT></svg>', 'script'],
    ['an event handler', '<svg onload="x()"></svg>', 'event handler'],
    ['a javascript: url', '<svg><a href="javascript:alert(1)"/></svg>', 'javascript: url'],
    ['a foreignObject', '<svg><foreignObject><div/></foreignObject></svg>', 'foreignObject'],
    [
      'an external image',
      '<svg><image href="https://evil.example/x.png"/></svg>',
      'external reference',
    ],
    [
      'an external use',
      '<svg><use xlink:href="https://evil.example/x.svg#a"/></svg>',
      'external reference',
    ],
    ['a relative href', '<svg><a href="/api/v1/auth/me"/></svg>', 'external reference'],
    [
      'a data: that is not an image',
      '<svg><image href="data:text/html,hi"/></svg>',
      'external reference',
    ],
    [
      'an entity declaration',
      '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg>&a;</svg>',
      'entity declaration',
    ],
    [
      'a handler installed by SMIL',
      '<svg><set attributeName="onload" to="alert(1)"/></svg>',
      'event handler',
    ],
    [
      'a handler animated into place',
      '<svg><animate attributeName="onbegin" to="alert(1)"/></svg>',
      'event handler',
    ],
    [
      'an unquoted SMIL handler',
      '<svg><set attributeName = onmouseover to="alert(1)"/></svg>',
      'event handler',
    ],
    [
      'a handler element',
      '<svg><handler type="text/javascript">alert(1)</handler></svg>',
      'handler',
    ],
    [
      'a stylesheet import',
      '<svg><style>@import url(https://evil.example/x.css);</style></svg>',
      'external reference',
    ],
    [
      'a stylesheet import with no url()',
      '<svg><style>@import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an external paint server',
      '<svg><style>rect{fill:url(https://evil.example/x.svg#p)}</style></svg>',
      'external reference',
    ],
    [
      'an external paint server in an attribute',
      '<svg><rect fill="url(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a script reached through a prefix bound to the SVG namespace',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>',
      'script',
    ],
    [
      'a script in the XHTML namespace',
      '<svg xmlns:h="http://www.w3.org/1999/xhtml"><h:script>alert(1)</h:script></svg>',
      'script',
    ],
    [
      'a prefixed foreignObject',
      '<svg xmlns:s="http://www.w3.org/2000/svg"><s:foreignObject><div/></s:foreignObject></svg>',
      'foreignObject',
    ],
    [
      'a prefixed handler',
      '<svg xmlns:s="http://www.w3.org/2000/svg"><s:handler type="text/javascript">alert(1)</s:handler></svg>',
      'handler',
    ],
    [
      'an href under a prefix of the author’s own choosing',
      '<svg xmlns:xl="http://www.w3.org/1999/xlink"><image xl:href="https://evil.example/x.png"/></svg>',
      'external reference',
    ],
    [
      'an href installed by SMIL, where the value is not in an href attribute at all',
      '<svg><set attributeName="xlink:href" to="https://evil.example/x.png"/></svg>',
      'external reference',
    ],
    [
      'an unprefixed href installed by SMIL',
      '<svg><animate attributeName=href values="https://evil.example/x.png"/></svg>',
      'external reference',
    ],
    [
      'an external DTD',
      '<!DOCTYPE svg SYSTEM "https://evil.example/x.dtd"><svg>&x;</svg>',
      'external reference',
    ],
    [
      'a stylesheet instruction',
      '<?xml-stylesheet type="text/xsl" href="#s"?><svg/>',
      'stylesheet instruction',
    ],
    [
      'an @import hidden behind a CSS escape',
      '<svg><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a url() hidden behind a CSS escape in a style attribute',
      '<svg><rect style="fill:\\75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    // The same escape spelled as a character reference: the XML parser decodes
    // it before the CSS tokeniser ever sees it, so the scanner must too.
    [
      'a decimal character reference for the backslash in a stylesheet',
      '<svg><style>@&#92;69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a hex character reference for the backslash in a style attribute',
      '<svg><rect style="fill:&#x5c;75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a named character reference for the backslash',
      '<svg><style>rect{fill:&bsol;75 rl(https://evil.example/x.svg#p)}</style></svg>',
      'external reference',
    ],
    // Presentation attributes are CSS-tokenised too, and the old rule never
    // looked at them — a literal escape was enough.
    [
      'an escape in a fill presentation attribute',
      '<svg><rect fill="\\75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'an escape in a filter presentation attribute',
      '<svg><rect filter="\\75 rl(https://evil.example/x.svg#f)"/></svg>',
      'external reference',
    ],
    [
      'an escape in a mask presentation attribute',
      '<svg><rect mask="&#92;75 rl(https://evil.example/x.svg#m)"/></svg>',
      'external reference',
    ],
    [
      'an escape in a clip-path presentation attribute',
      '<svg><rect clip-path="\\75 rl(https://evil.example/x.svg#c)"/></svg>',
      'external reference',
    ],
    // Decoding closes the entity spellings of every other literal too, not
    // just the backslash.
    [
      'an at-sign written as a character reference',
      '<svg><style>&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a javascript: url written as a character reference',
      '<svg><rect style="fill:&#106;avascript:alert(1)"/></svg>',
      'javascript: url',
    ],
    // Already refused as written — the value starts with neither `#` nor
    // `data:image/` — but worth pinning: decoding must not lose it.
    [
      'an href whose scheme is written as a character reference',
      '<svg><a href="&#106;avascript:alert(1)"/></svg>',
      'external reference',
    ],
    // Nesting, one layer deep: `&amp;#92;` is decoded to `&#92;` and then to
    // the backslash it spells.
    [
      'a doubly encoded backslash',
      '<svg><style>@&amp;#92;69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    // Deeper than the decoder goes. Nothing legitimate needs five rounds, so
    // text that is still decoding when the budget runs out is refused unread.
    [
      'encoding nested past the decoding budget',
      '<svg><style>@&amp;amp;amp;amp;#92;69 mport "https://evil.example/x.css";</style></svg>',
      'nested encoding',
    ],
  ])('refuses %s', (_, text, rule) => {
    expect(scanSvg(text)).toBe(rule)
  })

  it('finishes quickly on a body built to make the decoder backtrack', () => {
    const big =
      '<svg>' +
      '<style'.repeat(50_000) +
      'a="'.repeat(50_000) +
      '&amp;'.repeat(50_000) +
      '\\'.repeat(50_000) +
      '</svg>'
    const started = Date.now()
    scanSvg(big)
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('finishes quickly on a large body: every rule is anchored on a literal', () => {
    const big = '<svg>' + '<rect x="1"/>'.repeat(400_000) + '</svg>'
    const started = Date.now()
    expect(scanSvg(big)).toBeNull()
    expect(Date.now() - started).toBeLessThan(2000)
  })
})

describe('recognising an SVG', () => {
  it.each([
    ['<svg xmlns="http://www.w3.org/2000/svg"/>', true],
    ['\uFEFF<?xml version="1.0"?><svg/>', true],
    [
      '<?xml version="1.0"?>\n<!-- c --><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "x.dtd">\n<svg>',
      true,
    ],
    ['<svgs>', false],
    ['<html><svg/></html>', false],
    ['<?xml version="1.0"?><note/>', false],
    ['hello', false],
  ])('%p → %s', (text, expected) => {
    expect(looksLikeSvg(text)).toBe(expected)
  })
})
