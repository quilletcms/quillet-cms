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
  ])('refuses %s', (_, text, rule) => {
    expect(scanSvg(text)).toBe(rule)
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
