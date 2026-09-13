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
    // The known bound of the *raw* pass, pinned here because it has been
    // described wrongly before. The raw pass is structure-blind — it reads the
    // bytes, not the document — but what that costs is narrower than it sounds:
    // an attribute rule wants whitespace in front of the attribute name, and
    // drawn text almost never supplies it. So an href written as text is
    // accepted whether it points inside the file or outside it, same-origin or
    // not. What the blindness really costs is the two cases below the refusals
    // list, and those are the ones a reader should be shown.
    ['an href drawn as text', '<svg><text>href="/docs"</text></svg>'],
    ['a remote href drawn as text', '<svg><text>href="https://evil.example/x"</text></svg>'],
    ['an ampersand in an attribute value', '<svg><desc>x</desc><rect id="a&amp;b"/></svg>'],
    // A stray quote in drawn text, in a comment, in a processing instruction
    // or in a CDATA section is ordinary content. It must not change how
    // anything after it is read — and it must not refuse the file either.
    ['a quote in drawn text', '<svg><text>say a=" here</text><style>.a{fill:red}</style></svg>'],
    ['a quote in a comment', '<svg><!-- x=" --><style>.a{fill:red}</style></svg>'],
    [
      'a quote in a processing instruction',
      '<svg><?display a=" ?><style>.a{fill:red}</style></svg>',
    ],
    [
      'a quote in a CDATA section',
      '<svg><text><![CDATA[say a=" here]]></text><style>.a{fill:red}</style></svg>',
    ],
    ['an apostrophe in drawn text', "<svg><text>it's here</text><style>.a{fill:red}</style></svg>"],
    // The rewrite exists to stop refusing real exports. These are the shapes
    // the last three rounds each broke in turn.
    [
      'Tailwind-style escaped class selectors',
      '<svg><style>.w\\:1\\/2{width:50%}.text-\\[\\#1da1f2\\]{color:#1da1f2}.p-\\[2\\.5rem\\]{padding:2.5rem}</style><rect class="w:1/2"/></svg>',
    ],
    [
      'an icon font face with a glyph escape',
      '<svg><style><![CDATA[@font-face{font-family:"icomoon";src:url(#embedded)}.i:before{content:"\\e901"}]]></style></svg>',
    ],
    [
      'an Illustrator export',
      '<?xml version="1.0" encoding="utf-8"?><!DOCTYPE svg PUBLIC "-//W3C//DTD SVG 1.1//EN" "http://www.w3.org/Graphics/SVG/1.1/DTD/svg11.dtd"><svg version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" x="0px" y="0px" viewBox="0 0 24 24"><style type="text/css">.st0{fill:url(#SVGID_1_);}</style><linearGradient id="SVGID_1_"><stop offset="0" style="stop-color:#36C"/></linearGradient><path class="st0" d="M1 1h2v2H1z"/><use xlink:href="#SVGID_1_"/></svg>',
    ],
    [
      'an Inkscape export',
      '<?xml version="1.0" encoding="UTF-8" standalone="no"?><svg xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:svg="http://www.w3.org/2000/svg" xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"><sodipodi:namedview inkscape:zoom="1.4" inkscape:current-layer="layer1"/><metadata><rdf:RDF><cc:Work xmlns:cc="http://creativecommons.org/ns#"><dc:title>Salt &amp; Pepper</dc:title></cc:Work></rdf:RDF></metadata><g inkscape:label="Layer 1" id="layer1"><rect style="fill:#36c;stroke-width:0.5" width="4" height="4"/></g></svg>',
    ],
    [
      'a Figma export',
      '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><g clip-path="url(#clip0_1_2)"><path d="M12 2L2 7" stroke="#1E1E1E" stroke-width="1.5" stroke-linecap="round"/></g><defs><clipPath id="clip0_1_2"><rect width="24" height="24" fill="white"/></clipPath></defs></svg>',
    ],
    [
      'a typographic content escape beside a quote in drawn text',
      '<svg><text>a " b</text><style>.a:after{content:"\\201C"}.b:after{content:"\\A"}</style></svg>',
    ],
    // Reconstructing a style body's text content must not invent a rule out of
    // two halves that spell nothing once they are rejoined.
    [
      'an XML comment inside a style body',
      '<svg><style><!-- hidden from a pre-CSS browser -->.a{fill:url(#grad)}</style></svg>',
    ],
    [
      'a CDATA section and a comment in one style body',
      '<svg><style><!-- c --><![CDATA[.a:before{content:"\\e901"}]]>.b{fill:red}</style></svg>',
    ],
    ['a child element in a style body', '<svg><style><desc>notes</desc>.a{fill:red}</style></svg>'],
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
    // XML puts no limit on the leading zeros in a numeric reference and Chrome
    // decodes every one of them. A decoder that counts digits is a decoder
    // that can be walked past by padding.
    [
      'a zero-padded decimal reference for the at-sign',
      '<svg><style>&#000000064;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a zero-padded hex reference for the at-sign',
      '<svg><style>&#x000000040;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a zero-padded reference for the backslash',
      '<svg><style>@&#000000092;69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a zero-padded url( in a presentation attribute',
      '<svg><rect fill="&#000000117;rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a zero-padded url( in a style attribute',
      '<svg><rect style="fill:&#000000117;rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a zero-padded javascript: scheme',
      '<svg><rect style="fill:&#000000106;avascript:alert(1)"/></svg>',
      'javascript: url',
    ],
    [
      'a zero-padded href installed by SMIL',
      '<svg><use><set attributeName="&#000000104;ref" to="https://evil.example/x.svg"/></set></use></svg>',
      'external reference',
    ],
    [
      'a zero-padded handler installed by SMIL',
      '<svg><rect><set attributeName="&#000000111;nload" to="alert(1)"/></set></rect></svg>',
      'event handler',
    ],
    // A quote outside any tag used to end a region the decoder thought it was
    // in, switching decoding off for everything after it.
    [
      'an import after a quote in drawn text',
      '<svg><text>say a=" here</text><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a url( in a style attribute after a quote in drawn text',
      '<svg><text>say a=" here</text><rect style="fill:\\75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a url( in a presentation attribute after a quote in drawn text',
      '<svg><text>say a=" here</text><rect fill="\\75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a reference-spelled url( after a quote in drawn text',
      '<svg><text>say a=" here</text><rect style="fill:&#117;rl&#40;https://evil.example/x.svg#p&#41;"/></svg>',
      'external reference',
    ],
    [
      'an import after a quote in a comment',
      '<svg><!-- x=" --><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import after a quote in a processing instruction',
      '<svg><?display a=" ?><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import after a quote in a CDATA section',
      '<svg><text><![CDATA[say a=" here]]></text><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a nest past the budget after a quote in drawn text',
      '<svg><text>say a=" here</text><rect id="&amp;amp;amp;amp;amp;#92;"/></svg>',
      'nested encoding',
    ],
    // A decoded `&quot;` must not be able to move where the next attribute
    // value is thought to begin: the regions are settled before any decoding.
    [
      'a url( behind a quote decoded out of an earlier attribute',
      '<svg><rect id="&quot; style=" style="fill:\\75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'a url( in a presentation attribute behind a decoded quote',
      '<svg><rect id="&quot; fill=" fill="\\75 rl(https://evil.example/x.svg#p)"/></svg>',
      'external reference',
    ],
    [
      'an import behind a quote decoded out of an earlier attribute',
      '<svg><rect id="&quot; a="/><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a url( behind an apostrophe decoded out of an earlier attribute',
      "<svg><rect id='&apos; style=' style='fill:\\75 rl(https://evil.example/x.svg#p)'/></svg>",
      'external reference',
    ],
    // `xmlns:svg` binds a prefix to the SVG namespace, so `<svg:style>` is the
    // SVG style element and its body is a stylesheet. Every other rule already
    // takes the prefix; the regions must too.
    [
      'an import in a prefixed style element',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg"><svg:style>&#64;import &#34;https://evil.example/x.css&#34;;</svg:style></svg>',
      'external reference',
    ],
    [
      'an escaped import in a prefixed style element',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg"><svg:style>@\\69 mport "https://evil.example/x.css";</svg:style></svg>',
      'external reference',
    ],
    [
      'an escaped url( in a prefixed style element',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:svg="http://www.w3.org/2000/svg"><svg:style>rect{fill:\\75 rl(https://evil.example/x.svg#p)}</svg:style></svg>',
      'external reference',
    ],
    // A construct that is never closed must not be read as "the rest of the
    // file is inside me" — that is the same switch-the-pass-off shape, spelled
    // with five characters instead of one quote. The scan resumes just past the
    // opening delimiter, so what follows is still read.
    [
      'an import behind an unterminated comment',
      '<svg><!-- x <style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind an unterminated CDATA section',
      '<svg><![CDATA[x <style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind an unterminated processing instruction',
      '<svg><?x <style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind an unterminated internal subset',
      '<svg><!DOCTYPE a [ <style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind an internal subset a browser would close early',
      '<svg><!DOCTYPE a [ ><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind an unterminated attribute in a style element',
      '<svg><rect style="abc><style>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    // A `</style>` written inside a comment or a processing instruction is
    // character data, not an end tag. A region that believed it was stopped
    // there, and everything after it — the whole stylesheet the browser
    // actually loads — was never decoded.
    [
      'an import behind a closing tag written inside a comment',
      '<svg><style><!-- </style> -->&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an escaped import behind a closing tag written inside a comment',
      '<svg><style><!-- </style> -->@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind a closing tag written inside a processing instruction',
      '<svg><style><?x </style> ?>&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a paint server behind a closing tag written inside a comment',
      '<svg><rect width="20" height="20"/><style><!-- </style> -->rect{fill:&#117;rl(https://evil.example/x.svg#p)}</style></svg>',
      'external reference',
    ],
    [
      'a webfont behind a closing tag written inside a comment',
      '<svg><style><!-- </style> -->@font-face{font-family:f;src:&#117;rl(https://evil.example/x.woff)}</style><text font-family="f">a</text></svg>',
      'external reference',
    ],
    // An end tag closes a start tag only when the names match, so neither of
    // these ends the body either — they make the document ill-formed and leave
    // the rest of it a stylesheet.
    [
      'an import behind a closing tag whose case does not match',
      '<svg><style>a{}</stylE>&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import behind a closing tag with a leading colon',
      '<svg><style>a{}</:style>&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    // The browser tokenises the element's text content, so markup written
    // through the middle of a CSS token is not in the token at all — it is
    // dropped, and the two halves are handed over joined.
    [
      'an import split by an empty CDATA section',
      '<svg><style>@<![CDATA[]]>import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import split by an empty comment',
      '<svg><style>@<!---->import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import split by a processing instruction',
      '<svg><style>@<?p?>import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import split by a child element',
      '<svg><style>@<desc/>import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an at-sign wrapped in a CDATA section',
      '<svg><style><![CDATA[@]]>import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a reference-spelled import behind a CDATA-wrapped at-sign',
      '<svg><style><![CDATA[@]]>&#105;mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import split twice',
      '<svg><style>@<![CDATA[]]>im<![CDATA[]]>port "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'a url( split by a CDATA section',
      '<svg><rect width="20" height="20"/><style>rect{fill:ur<![CDATA[l(]]>https://evil.example/x.svg#p)}</style></svg>',
      'external reference',
    ],
    [
      'a url( split by a comment',
      '<svg><rect width="20" height="20"/><style>rect{fill:url<!---->(https://evil.example/x.svg#p)}</style></svg>',
      'external reference',
    ],
    [
      'a webfont url( split by a CDATA section',
      '<svg><style>@font-face{font-family:f;src:url<![CDATA[]]>(https://evil.example/x.woff)}</style><text font-family="f">a</text></svg>',
      'external reference',
    ],
    [
      'a split import in a prefixed style element',
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:sv="http://www.w3.org/2000/svg"><sv:style>@<![CDATA[]]>import "https://evil.example/x.css";</sv:style></svg>',
      'external reference',
    ],
    // The escape is rejoined before it is decoded, which is the browser's
    // order: text content first, CSS tokeniser second.
    [
      'a CSS escape split by a CDATA section',
      '<svg><style>@\\6<![CDATA[]]>9 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an import split by a child element with text in it',
      '<svg><style>@<desc></desc>import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    // A `</style>` inside a child element's attribute value belongs to the tag,
    // not to the stylesheet, so it closes nothing — the same truncation as the
    // comment, spelled with a tag instead.
    [
      'an import behind a closing tag written in a child attribute',
      '<svg><style><d a="</style>"/>&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    [
      'an escaped import behind a closing tag written in a child attribute',
      '<svg><style><d a=\'</style>\'/>@\\69 mport "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    // A stylesheet may write a `<` of its own; it must keep its end tag.
    [
      'an import after a stylesheet that writes a less-than in a string',
      '<svg><style>.a:before{content:"<b"}</style><style>&#64;import "https://evil.example/x.css";</style></svg>',
      'external reference',
    ],
    // The other half of the raw pass being structure-blind, and the half that
    // actually costs something: a drawing of an at-rule and a drawing of a
    // start tag are refused although a browser paints both. Pinned as refusals
    // rather than left to a description, because the description that was
    // carried forward used an `href` example that this scanner accepts.
    [
      'an at-rule drawn as text',
      '<svg><text>@import url(https://example.test/x.css)</text></svg>',
      'external reference',
    ],
    ['a start tag drawn as text', '<svg><text><script></text></svg>', 'script'],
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

  // A style body big enough to overflow a backtracking stack. The region pass
  // walks the document once by index, so size costs time and nothing else.
  it('answers on a style body larger than a regex engine could hold', () => {
    const big = '<svg><style>' + '.a{fill:#36c}'.repeat(700_000) + '</style></svg>'
    const started = Date.now()
    expect(scanSvg(big)).toBeNull()
    expect(Date.now() - started).toBeLessThan(4000)
  })

  // Reconstructing a style body's text content is a second walk of the same
  // bytes, not a second parse. A body built end to end out of splitters — and
  // one built out of `<` that open nothing at all, where the walk has the least
  // to skip and the most to decide — cost one more linear pass and no more.
  it('answers on a style body split into pieces from end to end', () => {
    const big = '<svg><style>' + '<![CDATA[a]]>b'.repeat(500_000) + '</style></svg>'
    const started = Date.now()
    expect(scanSvg(big)).toBeNull()
    expect(Date.now() - started).toBeLessThan(4000)
  })

  it('answers on a style body full of markup that opens nothing', () => {
    const big = '<svg><style>' + '<d '.repeat(2_000_000) + '</style></svg>'
    const started = Date.now()
    expect(scanSvg(big)).toBeNull()
    expect(Date.now() - started).toBeLessThan(4000)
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
