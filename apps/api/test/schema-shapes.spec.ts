import {
  BAD_REF,
  OPEN_PROPERTIES,
  UNWALKABLE_KEYWORDS,
  unsupportedKeyword,
  validateSchemaDocument,
} from '../src/schemas/meta-validation'
import { descendSchema, WALKED_KEYWORDS } from '../src/schemas/schema-paths'

/**
 * Every keyword a stored schema may carry, and what this API does with it.
 *
 * The table is the contract between two files that have to agree by
 * construction: `schema-paths`'s descent is the only thing that finds a rich
 * text field, a link, a reference or a group, so a shape it cannot walk is a
 * shape whose fields no gate on the write path can see — and the sanitiser
 * silently stops applying to them. So every keyword is in exactly one bucket:
 *
 * - `walked`: the descent goes through it and reports the paths below it.
 * - `refused`: the schema gate refuses it, so the descent never meets it.
 * - `harmless`: it constrains or annotates a value the descent already found,
 *   and says nothing about *where* values are.
 *
 * A keyword in none of them, or in two, fails here. That is the point: the next
 * person to teach the walk a keyword, or to add one to the refused list, has to
 * come through this table — and a keyword that reaches neither list is exactly
 * the defect this table exists to catch.
 */
const KEYWORDS: Record<string, 'walked' | 'refused' | 'harmless'> = {
  // Where a value lives — the descent's business.
  properties: 'walked',
  prefixItems: 'walked',
  items: 'walked',
  oneOf: 'walked',
  $ref: 'walked',

  // Where a value lives, in a way the descent has no pattern for.
  anyOf: 'refused',
  allOf: 'refused',
  not: 'refused',
  if: 'refused',
  then: 'refused',
  else: 'refused',
  contains: 'refused',
  dependentSchemas: 'refused',
  dependentRequired: 'refused',
  propertyNames: 'refused',
  patternProperties: 'refused',
  unevaluatedProperties: 'refused',
  unevaluatedItems: 'refused',
  $anchor: 'refused',
  $dynamicAnchor: 'refused',
  $dynamicRef: 'refused',
  $recursiveAnchor: 'refused',
  $recursiveRef: 'refused',

  // A value's shape, and the things people write about it.
  additionalProperties: 'harmless',
  type: 'harmless',
  enum: 'harmless',
  const: 'harmless',
  format: 'harmless',
  pattern: 'harmless',
  minLength: 'harmless',
  maxLength: 'harmless',
  minimum: 'harmless',
  maximum: 'harmless',
  exclusiveMinimum: 'harmless',
  exclusiveMaximum: 'harmless',
  multipleOf: 'harmless',
  minItems: 'harmless',
  maxItems: 'harmless',
  uniqueItems: 'harmless',
  minContains: 'harmless',
  maxContains: 'harmless',
  minProperties: 'harmless',
  maxProperties: 'harmless',
  required: 'harmless',
  default: 'harmless',
  title: 'harmless',
  description: 'harmless',
  $comment: 'harmless',
  examples: 'harmless',
  deprecated: 'harmless',
  readOnly: 'harmless',
  writeOnly: 'harmless',
  contentEncoding: 'harmless',
  contentMediaType: 'harmless',
  contentSchema: 'harmless',
  $schema: 'harmless',
  $id: 'harmless',
  $defs: 'harmless',
  'x-quillet': 'harmless',
}

const bucket = (which: string): string[] =>
  Object.entries(KEYWORDS)
    .filter(([, value]) => value === which)
    .map(([name]) => name)

/** How a hand-editor would write each refused keyword, on one property. */
const USES: Record<string, unknown> = {
  anyOf: [{ type: 'string' }],
  allOf: [{ type: 'string' }],
  not: { type: 'null' },
  if: { type: 'string' },
  then: { type: 'string' },
  else: { type: 'string' },
  contains: { type: 'string' },
  dependentSchemas: { a: { type: 'object' } },
  dependentRequired: { a: ['b'] },
  propertyNames: { maxLength: 8 },
  patternProperties: { '^a': { type: 'string' } },
  unevaluatedProperties: false,
  unevaluatedItems: false,
  $anchor: 'somewhere',
  $dynamicAnchor: 'somewhere',
  $dynamicRef: '#somewhere',
  // A string, not `true`: 2020-12's meta-schema types this one, and its own
  // refusal would answer first — the rule being tested here is the class.
  $recursiveAnchor: 'somewhere',
  $recursiveRef: '#',
}

describe('the gate and the walk describe complementary sets of shapes', () => {
  it('puts every keyword in exactly one bucket, and the code in the same one', () => {
    // The lists the code keeps, against the table a person maintains: adding a
    // keyword to either without saying which bucket it is in fails here.
    expect([...UNWALKABLE_KEYWORDS].sort()).toEqual(bucket('refused').sort())
    expect([...WALKED_KEYWORDS].sort()).toEqual(bucket('walked').sort())
    // No keyword in two buckets: `Record` makes that unrepresentable, so what
    // is left to check is that nothing is missing from the table.
    for (const keyword of [...UNWALKABLE_KEYWORDS, ...WALKED_KEYWORDS]) {
      expect(KEYWORDS[keyword]).toBeDefined()
    }
  })

  it.each(bucket('refused'))('refuses `%s` on a property, at its own path', (keyword) => {
    const fields = validateSchemaDocument({
      type: 'object',
      properties: { f: { type: 'string', [keyword]: USES[keyword] } },
    })
    expect(fields?.[`content.properties.f.${keyword}`]).toBe(unsupportedKeyword(keyword))
  })

  it.each(bucket('refused'))('refuses `%s` at the root too', (keyword) => {
    const fields = validateSchemaDocument({
      type: 'object',
      properties: { f: { type: 'string' } },
      [keyword]: USES[keyword],
    })
    expect(fields?.[`content.${keyword}`]).toBe(unsupportedKeyword(keyword))
  })

  it('refuses an open `additionalProperties`, and accepts the closed one', () => {
    // The rule is about the *value*, so the sentence names the shape rather
    // than the keyword: `false` is what every component the builder writes
    // carries, and "schemas using additionalProperties" would be false.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { f: { type: 'string' } },
        additionalProperties: true,
      }),
    ).toEqual({ 'content.additionalProperties': OPEN_PROPERTIES })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { g: { type: 'object', properties: {}, additionalProperties: {} } },
      }),
    ).toEqual({ 'content.properties.g.additionalProperties': OPEN_PROPERTIES })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { f: { type: 'string' } },
        additionalProperties: false,
      }),
    ).toBeNull()
  })

  it('refuses a `$ref` to a pointer, and keeps the bare name', () => {
    // The descent does resolve a pointer, but only inside the document it
    // points into and only for a body stored before this rule: a component is
    // named by its key here, which is the sentence `$ref` already had.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { box: { $ref: '#/$defs/box' } },
        $defs: { box: { type: 'object', properties: { x: { type: 'string' } } } },
      }),
    ).toEqual({ 'content.properties.box.$ref': BAD_REF })
    expect(
      validateSchemaDocument({ type: 'object', properties: { cta: { $ref: 'cta' } } }),
    ).toBeNull()
  })

  it('still accepts a component and a block list', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        title: 'Page',
        properties: {
          title: { type: 'string' },
          body: { type: 'string', 'x-quillet': { widget: 'richtext' }, maxLength: 400 },
          shot: { type: 'object', 'x-quillet': { widget: 'image', accept: ['image/png'] } },
          more: { type: 'object', 'x-quillet': { widget: 'link' } },
          hero: { $ref: 'hero' },
          address: {
            type: 'object',
            properties: { city: { type: 'string' } },
            additionalProperties: false,
          },
          sections: {
            type: 'array',
            items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
            maxItems: 20,
          },
          slots: {
            type: 'array',
            prefixItems: [{ type: 'object', 'x-quillet': { ref: 'cta' } }],
            items: { type: 'string' },
          },
        },
        required: ['title'],
        additionalProperties: false,
        'x-quillet': { preview: 'title' },
      }),
    ).toBeNull()
  })

  it.each(bucket('walked'))(
    'has a path below `%s`, which is what walked means',
    async (keyword) => {
      const CTA: Record<string, unknown> = {
        type: 'object',
        properties: { label: { type: 'string' } },
      }
      const under: Record<string, unknown> = {
        properties: { type: 'object', properties: { f: { type: 'string' } } },
        prefixItems: { type: 'array', prefixItems: [{ type: 'string' }] },
        items: { type: 'array', items: { type: 'string' } },
        oneOf: { oneOf: [{ $ref: 'cta' }] },
        $ref: { $ref: 'cta' },
      }
      const { paths } = await descendSchema(
        { type: 'object', properties: { f: under[keyword] } },
        async (name) => (name === 'cta' ? CTA : null),
      )
      // A leaf *below* `f`, rather than `f` itself: that is the difference
      // between a keyword the walk goes through and one it stops at.
      expect(paths.map((entry) => entry.path).filter((path) => path.startsWith('f.'))).not.toEqual(
        [],
      )
    },
  )
  /**
   * The three keywords that say "this property *is* its value", each of which
   * once ended the walk at its own node.
   *
   * Ending it there was the hole: ajv goes on applying a `properties`,
   * `prefixItems`, `items` or `oneOf` written beside one of them, so a rich
   * text field under such a node was stored, published and served with its
   * `<script>` intact — and the shared-field refusal, the link and reference
   * checks and the group check all went quiet at the same time. The gate tests
   * a node's keywords one at a time and cannot see a *pair*, which is why the
   * agreement has to be a property of the walk.
   */
  const STOPS: Record<string, Record<string, unknown>> = {
    'x-quillet.widget': { type: 'object', 'x-quillet': { widget: 'video' } },
    'x-quillet.ref': { type: 'object', 'x-quillet': { ref: 'cta' } },
    $ref: { type: 'object', $ref: 'cta' },
  }

  /** The same descent keywords, each carrying one field only it can produce. */
  const DESCENTS: Record<string, { use: Record<string, unknown>; below: string }> = {
    properties: { use: { properties: { deep: { type: 'string' } } }, below: 'f.deep' },
    prefixItems: { use: { prefixItems: [{ type: 'string' }] }, below: 'f.0' },
    items: { use: { items: { type: 'string' } }, below: 'f.*' },
    oneOf: { use: { oneOf: [{ $ref: 'other' }] }, below: 'f.only' },
  }

  const PAIRS = Object.keys(STOPS).flatMap((stop) =>
    Object.keys(DESCENTS).map((descent) => [stop, descent] as const),
  )

  it.each(PAIRS)(
    'walks a `%s` node that also carries `%s`, because ajv applies both',
    async (stop, descent) => {
      const CTA: Record<string, unknown> = {
        type: 'object',
        properties: { label: { type: 'string' } },
      }
      const OTHER: Record<string, unknown> = {
        type: 'object',
        properties: { only: { type: 'string' } },
      }
      const { paths } = await descendSchema(
        { type: 'object', properties: { f: { ...STOPS[stop], ...DESCENTS[descent].use } } },
        async (name) => (name === 'cta' ? CTA : name === 'other' ? OTHER : null),
      )
      // The field *the descent keyword itself* puts below `f`, rather than any
      // path below it: a node the walk stops at while ajv keeps going is a
      // field no gate can see, and the stop keyword's own target must not
      // stand in for it.
      expect(paths.map((entry) => entry.path)).toContain(DESCENTS[descent].below)
    },
  )
})
