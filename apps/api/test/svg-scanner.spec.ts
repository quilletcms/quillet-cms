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
