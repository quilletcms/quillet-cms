/** What a refused SVG is told: one sentence, because the uploader is the one who can fix it. */
export const UNSAFE_SVG =
  'This SVG contains scripts, event handlers or external references; remove them first.'

/**
 * A refusal rather than a rewrite (§7.5): a sanitiser would change the bytes,
 * and the bytes are the asset. Every expression is anchored on a literal so
 * none can backtrack; `[^>]*` runs are bounded by the next `>`.
 */
const RULES: [name: string, pattern: RegExp][] = [
  ['script', /<script/i],
  ['event handler', /\son[a-z]+\s*=/i],
  ['javascript: url', /javascript:/i],
  ['foreignObject', /<foreignobject/i],
  ['entity declaration', /<!entity/i],
  // Any `href`/`xlink:href` — on `<use>`, `<image>`, `<a>` or anything else —
  // whose value is not a fragment or an inline image. Two branches rather than
  // an optional quote: `["']?` can match nothing, so backtracking would step
  // over the opening quote and read `"` itself as the value — which made every
  // `href="#a"` an external reference. Quoted and unquoted are separate, and
  // neither can give the quote back.
  [
    'external reference',
    /\s(?:xlink:)?href\s*=\s*(?:["']\s*(?!#|data:image\/)|(?!["']|#|data:image\/))/i,
  ],
]

/** The name of the first rule the text trips, or `null` when it trips none. */
export function scanSvg(text: string): string | null {
  for (const [name, pattern] of RULES) if (pattern.test(text)) return name
  return null
}
