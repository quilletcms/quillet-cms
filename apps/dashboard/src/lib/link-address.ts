/**
 * What a link may point at, said before the server says it (§8.4).
 *
 * One module because two controls ask the same question — the Link field's
 * address box and the rich text editor's link dialog — and the API refuses
 * both with one sentence. Two copies of a scheme list is how an editor offers
 * a link that the save then takes away.
 */

/** The four schemes the API accepts. */
export const SCHEMES = ['http:', 'https:', 'mailto:', 'tel:'] as const

/** The API's own sentence for an address with any other scheme. */
export const BAD_SCHEME = 'Use an http, https, mailto or tel address.'

/**
 * Why this address cannot be stored, or `null` while it can.
 *
 * An address still being typed is not yet wrong: `htt` is on its way to
 * `https://`, and a box that goes red on the third keystroke is a box that is
 * red the whole time somebody is filling it in. So anything that does not
 * parse as an absolute address at all is left alone, and only a *parsed*
 * address with a scheme the API refuses is reported.
 */
export function schemeProblem(address: string): string | null {
  if (address.trim() === '') return null
  let parsed: URL
  try {
    parsed = new URL(address)
  } catch {
    return null
  }
  return SCHEMES.includes(parsed.protocol as (typeof SCHEMES)[number]) ? null : BAD_SCHEME
}
