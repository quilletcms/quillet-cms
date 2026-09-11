import type { APIRequestContext } from '@playwright/test'
import { INDEX_SEGMENT } from '@/lib/key'
import { putDocument } from './helpers'

/**
 * Binds `landing/` to a schema, for the specs that are about the binding.
 *
 * Opt-in rather than part of the worker's seed. A folder default changes what
 * every document under it is — the view it opens in, the checks a save runs,
 * the count a schema reports — and a seed that bound `landing/` for everybody
 * left every spec's expectations resting on a rule three of them cared about,
 * and made the plain JSON editor of `landing/hero` reachable only through a
 * click. A spec that wants the form view, the refusal or the count calls this
 * against a project of its own; the shared seed stays unbound and read-only.
 */
export async function bindLandingSchema(
  request: APIRequestContext,
  slug: string,
  name = 'hero',
): Promise<void> {
  await putDocument(request, {
    slug,
    key: `landing/${INDEX_SEGMENT}`,
    type: 'json',
    content: { defaultSchema: name },
  })
}
