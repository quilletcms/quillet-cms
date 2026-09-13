import type { APIRequestContext } from '@playwright/test'
import { INDEX_SEGMENT, SCHEMAS_SEGMENT } from '@/lib/key'
import { publishDocuments, putDocument } from './helpers'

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

/**
 * `cta`, as design §4.4 builds it: a label and a link, both required.
 *
 * Written exactly as `emitSchema` writes it (`lib/schema-builder.ts`), keyword
 * for keyword, so the one spec that *builds* this component through the form
 * can assert its JSON tab against §3.5's emission and this seed cannot drift
 * away from what the builder produces without that assertion saying so.
 */
const CTA = {
  type: 'object',
  title: 'CTA',
  properties: {
    label: { type: 'string' },
    link: { type: 'object', 'x-quillet': { widget: 'link' } },
  },
  required: ['label', 'link'],
  additionalProperties: false,
  'x-quillet': { preview: 'label', order: ['label', 'link'] },
}

/**
 * `hero`: §4.4's headline, image and embedded `cta`, plus one shared field.
 *
 * `sku` is the addition, and it is here rather than in §4.4 because §5's rule
 * has two halves and only one of them can be seen on a component that has no
 * shared field. Inside a block list the flag is *inert* — v1 merges an array
 * whole, so `sharedPathsOf` stops at the array — which means a translation of
 * a page draws `sku` inside its hero block. The other half is on `page`.
 */
const HERO = {
  type: 'object',
  title: 'Hero',
  properties: {
    headline: { type: 'string' },
    image: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/*'] } },
    cta: { $ref: 'cta' },
    sku: { type: 'string', 'x-quillet': { translatable: false } },
  },
  required: ['headline'],
  additionalProperties: false,
  'x-quillet': { preview: 'headline', order: ['headline', 'image', 'cta', 'sku'] },
}

/**
 * `page`: §4.4's title and block list, plus the other half of §5.
 *
 * `audience` is shared at the *root*, where the flag does act: on a
 * translation there is no control for it, the fields that remain say "Shared
 * across locales.", and delivery serves the default locale's value without
 * listing it in `_meta.fallbacks` — which is the one assertion that tells
 * "shared" apart from "untranslated".
 */
const PAGE = {
  type: 'object',
  title: 'Page',
  properties: {
    title: { type: 'string' },
    sections: {
      type: 'array',
      items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
      maxItems: 20,
    },
    audience: { type: 'string', 'x-quillet': { translatable: false } },
  },
  required: ['title'],
  additionalProperties: false,
  'x-quillet': { preview: 'title', order: ['title', 'sections', 'audience'] },
}

/**
 * `settings`: a singleton (§6.6), which §4.4 has no example of.
 *
 * One required string, so the seed the library writes on the first Open
 * instance — `{ siteName: '' }` — is a body the API accepts. A singleton whose
 * first instance could not be saved would make the row's own action a 422.
 */
const SETTINGS = {
  type: 'object',
  title: 'Settings',
  properties: { siteName: { type: 'string' } },
  required: ['siteName'],
  additionalProperties: false,
  'x-quillet': { preview: 'siteName', singleton: true, order: ['siteName'] },
}

/**
 * The three components of the component-builder design §4.4, plus a singleton.
 *
 * Written through the API rather than through the builder, because most specs
 * here are about something *else* — an instance, a translation, a delete
 * refusal — and building three components through the form first would be
 * three minutes per spec proving what `components.spec.ts` proves once.
 *
 * Published, because an instance cannot be published against an unpublished
 * component and a block list's `$ref`s must be live.
 *
 * Region-qualified nowhere — a component has no locale — but written into the
 * project's `en-US`, which is where `putDocument` puts a document by default
 * and where a component's one row lives.
 */
export async function seedComponents(request: APIRequestContext, slug: string): Promise<void> {
  for (const [name, body] of [
    ['cta', CTA],
    ['hero', HERO],
    ['page', PAGE],
    ['settings', SETTINGS],
  ] as const) {
    await putDocument(request, {
      slug,
      key: `${SCHEMAS_SEGMENT}/${name}`,
      type: 'json',
      content: body,
    })
  }
  // In dependency order, one publish at a time: publishing a component whose
  // bare `$ref`s are not live is refused, so `cta` before `hero` before `page`.
  for (const name of ['cta', 'hero', 'page', 'settings']) {
    await publishDocuments(request, slug, [{ key: `${SCHEMAS_SEGMENT}/${name}`, locale: 'en-US' }])
  }
}
