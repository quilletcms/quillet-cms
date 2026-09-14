/**
 * Whether the component declares the shape of a page (design §3.2).
 *
 * `unknown` rather than a body type, for the reason `isSingletonSchema` takes
 * one: a caller may be holding the schema *being written*, straight off a
 * request, and a cast at that call site would be the only place this question
 * was asked of something unchecked.
 *
 * One reader rather than an inline `body['x-quillet']?.page === true` wherever
 * it is needed. There are three surfaces that have to agree — the listing's
 * `page` flag, the dashboard's fourth content kind, and whatever asks next —
 * and a second spelling is how two of them come to disagree about a component
 * somebody is looking at.
 *
 * Deliberately says nothing about `seo` or about a block list. A page component
 * may have neither (design §3.4): the flag is the author's statement about what
 * they are building, and the dashboard's notice is what points out that the
 * statement is not yet backed by any fields.
 */
export function isPageSchema(body: unknown): boolean {
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return false
  const keyword = (body as Record<string, unknown>)['x-quillet']
  if (keyword === null || typeof keyword !== 'object' || Array.isArray(keyword)) return false
  return (keyword as { page?: unknown }).page === true
}
