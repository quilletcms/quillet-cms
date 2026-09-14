/**
 * What a new page component starts from (design §3.4, §7.4).
 *
 * Not enforced anywhere: a page component may have no SEO and no blocks, and
 * the API refuses neither. This is what makes the *normal* way of making one
 * produce both — the mitigation §3.4 names for the cost §3.1 accepts.
 *
 * No `blocks` property, and none in `order` (RULING 23): `simple-schema.ts`
 * refuses an `items.oneOf` of zero length (`NotSimple(REASONS.blockListItems)`),
 * so a seeded empty block list would fail the very Form view the seed exists
 * to open into. Which components a page may hold is also the author's first
 * real decision, and guessing it — seeding whatever component happens to exist
 * on the day — would be worse than leaving it for them to add. The builder
 * offers "Block list" (`BUILDER_TYPES` in `schema-builder.ts`) the moment they
 * want one.
 *
 * The SEO group's own `title` is carried as `x-quillet.label` rather than the
 * JSON Schema `title` keyword: the builder's `unwritable` check
 * (`schema-builder.ts`) does not know a property-level `title`, so a schema
 * that had one would refuse to open on the Builder tab at all — exactly the
 * screen this seed exists to land on.
 */
export function pageSeedSchema(): Record<string, unknown> {
  return {
    type: 'object',
    title: 'Page',
    properties: {
      seo: {
        type: 'object',
        'x-quillet': {
          role: 'seo',
          label: 'SEO',
          order: ['title', 'description', 'ogImage', 'canonical', 'noIndex'],
        },
        properties: {
          title: { type: 'string', 'x-quillet': { label: 'Title' } },
          description: {
            type: 'string',
            'x-quillet': { label: 'Description', widget: 'textarea' },
          },
          ogImage: {
            type: 'object',
            'x-quillet': { label: 'Social image', widget: 'image' },
          },
          canonical: {
            type: 'string',
            format: 'uri',
            'x-quillet': { label: 'Canonical URL' },
          },
          noIndex: {
            type: 'boolean',
            'x-quillet': { label: 'Hide from search engines' },
          },
        },
        additionalProperties: false,
      },
    },
    additionalProperties: false,
    'x-quillet': { page: true, order: ['seo'] },
  }
}
