import {
  BAD_DEFAULT,
  BAD_REF,
  BLOCKS_BY_NAME,
  CODE_NEEDS_LANGUAGE,
  COMPONENT_RESERVED,
  DESCRIPTION_TOO_LONG,
  EMPTY_TITLE,
  FORMAT_CHOICES,
  LANGUAGE_CHOICES,
  LANGUAGE_NEEDS_CODE,
  NO_DEFAULT_HERE,
  ORDER_NEEDS_PROPERTIES,
  PAGE_IS_ROOT,
  PATTERN_MAY_BACKTRACK,
  PATTERN_TOO_LONG,
  PATTERN_WILL_NOT_COMPILE,
  PLACEHOLDER_NAME_INVALID,
  PLACEHOLDERS_NEED_WIDGET,
  pluralDefinesItsShape,
  PLURAL_INSIDE_SHARED,
  PLURAL_IS_FIELD,
  PLURAL_IS_TRANSLATED,
  placeholdersAtMost,
  PREVIEW_IS_ROOT,
  metaValidator,
  PREVIEW_MUST_BE_TEXT,
  ROLE_ACTION_NEEDS_LINK,
  ROLE_CHOICES,
  ROLE_IS_FIELD,
  ROLE_MEDIA_NEEDS_FILE,
  ROLE_SEO_NEEDS_GROUP,
  roleNeedsText,
  SCHEMA_ID,
  SINGLETON_IS_ROOT,
  TEMPLATE_NEEDS_STRING,
  TITLE_TOO_LONG,
  TRANSLATABLE_IS_FIELD,
  WIDGET_CHOICES,
  WIDGET_NEEDS_OBJECT,
  fileSettingNeedsWidget,
  ACCEPT_IS_A_MIME_TYPE,
  ACCEPT_NEEDS_ONE,
  acceptAtMost,
  MAX_ACCEPT_ENTRIES,
  MAX_BYTES_AT_LEAST_ONE,
  MAX_BYTES_IS_WHOLE,
  unsupportedKeyword,
  listedTwice,
  missingFromOrder,
  notAField,
  notAFieldOfObject,
  refOrWidget,
  validateSchemaDocument,
} from '../src/schemas/meta-validation'

/** A schema whose only interesting part is the `pattern` under test. */
function withPattern(pattern: string): unknown {
  return {
    type: 'object',
    properties: { code: { type: 'string', pattern } },
  }
}

describe('the pattern linter', () => {
  /**
   * Shapes that can backtrack exponentially.
   *
   * Every one of these is a quantifier applied to something that can match the
   * same text in more than one way — which is what makes the number of ways to
   * fail grow with the length of the input rather than with the size of the
   * pattern. Node cannot time a regular expression out, so a forty-character
   * string against one of these takes the shared event loop with it.
   */
  const REFUSED = [
    ['a quantified group whose body is itself quantified', '^(a+)+$'],
    ['the same with a star', '^(a*)*$'],
    ['overlapping alternatives under a quantifier', '^(a|aa)+$'],
    ['a quantified group matching anything', '^(.*)*x$'],
    ['a backreference', '^(.*)\\1$'],
    // The leading atom is only a disambiguator if the *rest* of the body
    // cannot eat it too. In every one of these it can, so a repetition can
    // still begin where the previous one could have ended — the shape the
    // fixed-atom rule used to wave through.
    ['a fixed atom its own body can also match', '^(aa*)+$'],
    ['the same through a class', '^([a-z][a-z]*)+$'],
    ['the same through an escape', '^(\\d\\d*)+$'],
    ['a class whose members overlap what follows', '^([ab][b-c]*)+$'],
  ] as const

  it.each(REFUSED)('refuses %s', (_why, pattern) => {
    expect(validateSchemaDocument(withPattern(pattern))).toEqual({
      'content.properties.code.pattern': PATTERN_MAY_BACKTRACK,
    })
  })

  /**
   * The shapes real schemas are made of.
   *
   * The linter has to be conservative in both directions: a slug, a month, a
   * scheme, an address and a title case name are what authors actually write,
   * and a gate that refused them would be a gate authors work around.
   */
  const ACCEPTED = [
    ['a slug', '^[a-z0-9-]+$'],
    ['a year and month', '^\\d{4}-\\d{2}$'],
    ['a scheme, grouped but not repeated', '^(https?)://'],
    ['an address', '^[^@]+@[^@]+$'],
    // Nested by star height and safe by construction: each repetition has to
    // start with a space, so two of them can never claim the same characters.
    ['a title-case name', '^[A-Z][a-z]*( [A-Z][a-z]*)*$'],
    // The disambiguator still disambiguates when it is genuinely disjoint from
    // the body behind it: nothing after the `-` can be a `-`, so two
    // repetitions can never claim the same characters.
    ['a dash-separated run of digits', '^(-[0-9]+)+$'],
    ['a disjoint literal in front of a class', '^(:[a-z]*)+$'],
  ] as const

  it.each(ACCEPTED)('accepts %s', (_why, pattern) => {
    expect(validateSchemaDocument(withPattern(pattern))).toBeNull()
  })

  it('keeps the length and compile checks in front of it', () => {
    expect(validateSchemaDocument(withPattern('a'.repeat(257)))).toEqual({
      'content.properties.code.pattern': PATTERN_TOO_LONG,
    })
    expect(validateSchemaDocument(withPattern('('))).toEqual({
      'content.properties.code.pattern': PATTERN_WILL_NOT_COMPILE,
    })
  })

  it('checks the keys of patternProperties the same way', () => {
    const content = {
      type: 'object',
      patternProperties: { '^(a+)+$': { type: 'string' } },
    }
    // Both: the shape is refused (nothing downstream can walk it) and the
    // regular expression is still linted, because the lint is the thing that
    // keeps a pathological pattern out of the engine if this rule is ever
    // relaxed.
    expect(validateSchemaDocument(content)).toEqual({
      'content.patternProperties': unsupportedKeyword('patternProperties'),
      'content.patternProperties.^(a+)+$': PATTERN_MAY_BACKTRACK,
    })
  })
})

/**
 * What the process-wide meta validator is holding: the schemas registered by
 * `$id` and the compiled copies it has cached.
 *
 * `_cache` is ajv's own, reached through a cast because the invariant is about
 * exactly that map: it is keyed by the schema *object*, and `checkDefault`
 * builds a fresh one every call, so an entry left in it is never a hit again —
 * only growth.
 */
function sharedValidator(): { refs: number; cached: number } {
  const ajv = metaValidator() as unknown as { refs: object; _cache: Map<unknown, unknown> }
  return { refs: Object.keys(ajv.refs).length, cached: ajv._cache.size }
}

/** A component with two text fields, which most cases below bend one rule of. */
function component(extra: Record<string, unknown> = {}): unknown {
  return {
    type: 'object',
    title: 'Hero',
    properties: { headline: { type: 'string' }, blurb: { type: 'string' } },
    required: ['headline'],
    additionalProperties: false,
    'x-quillet': { order: ['headline', 'blurb'] },
    ...extra,
  }
}

describe('the component settings', () => {
  it('accepts everything the builder writes', () => {
    expect(
      validateSchemaDocument(
        component({
          description: 'The block at the top of a landing page.',
          'x-quillet': { preview: 'headline', order: ['headline', 'blurb'], singleton: true },
        }),
      ),
    ).toBeNull()
  })

  it('bounds the root title and description', () => {
    expect(validateSchemaDocument(component({ title: 'x'.repeat(81) }))).toEqual({
      'content.title': TITLE_TOO_LONG,
    })
    expect(validateSchemaDocument(component({ title: '' }))).toEqual({
      'content.title': EMPTY_TITLE,
    })
    expect(validateSchemaDocument(component({ description: 'x'.repeat(501) }))).toEqual({
      'content.description': DESCRIPTION_TOO_LONG,
    })
  })

  it('checks the preview field names a root text field, at the root', () => {
    expect(
      validateSchemaDocument(
        component({ 'x-quillet': { order: ['headline', 'blurb'], preview: 'foo' } }),
      ),
    ).toEqual({ 'content.x-quillet.preview': notAField('foo') })

    const notText = {
      type: 'object',
      properties: { count: { type: 'number' } },
      'x-quillet': { order: ['count'], preview: 'count' },
    }
    expect(validateSchemaDocument(notText)).toEqual({
      'content.x-quillet.preview': PREVIEW_MUST_BE_TEXT,
    })

    const nested = {
      type: 'object',
      properties: {
        address: {
          type: 'object',
          properties: { city: { type: 'string' } },
          'x-quillet': { order: ['city'], preview: 'city' },
        },
      },
      'x-quillet': { order: ['address'] },
    }
    expect(validateSchemaDocument(nested)).toEqual({
      'content.properties.address.x-quillet.preview': PREVIEW_IS_ROOT,
    })
  })

  it('checks order names every property of its own object, once', () => {
    expect(
      validateSchemaDocument(component({ 'x-quillet': { order: ['headline', 'foo'] } })),
    ).toEqual({ 'content.x-quillet.order.1': notAFieldOfObject('foo') })
    expect(
      validateSchemaDocument(component({ 'x-quillet': { order: ['headline', 'headline'] } })),
    ).toEqual({ 'content.x-quillet.order.1': listedTwice('headline') })
    expect(validateSchemaDocument(component({ 'x-quillet': { order: ['headline'] } }))).toEqual({
      'content.x-quillet.order': missingFromOrder('blurb'),
    })
    // A property has no properties of its own, so it has no order either.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { order: ['a'] } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.order': ORDER_NEEDS_PROPERTIES })
  })

  it('keeps singleton at the root', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { singleton: true } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.singleton': SINGLETON_IS_ROOT })
  })

  it('names the widgets it knows, and what each one needs', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { body: { type: 'string', 'x-quillet': { widget: 'wysiwyg' } } },
      }),
    ).toEqual({ 'content.properties.body.x-quillet.widget': WIDGET_CHOICES })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { snippet: { type: 'string', 'x-quillet': { widget: 'code' } } },
      }),
    ).toEqual({ 'content.properties.snippet.x-quillet.widget': CODE_NEEDS_LANGUAGE })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          snippet: { type: 'string', 'x-quillet': { widget: 'code', language: 'cobol' } },
        },
      }),
    ).toEqual({ 'content.properties.snippet.x-quillet.language': LANGUAGE_CHOICES })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          body: { type: 'string', 'x-quillet': { widget: 'markdown', language: 'json' } },
        },
      }),
    ).toEqual({ 'content.properties.body.x-quillet.language': LANGUAGE_NEEDS_CODE })

    // `video` and `link` join `image` and `file` under the object rule.
    for (const widget of ['video', 'link'] as const) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { slot: { type: 'string', 'x-quillet': { widget } } },
        }),
      ).toEqual({ [`content.properties.slot.x-quillet`]: WIDGET_NEEDS_OBJECT })
    }
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          clip: { type: 'object', 'x-quillet': { widget: 'video' } },
          more: { type: 'object', 'x-quillet': { widget: 'link' } },
          prose: { type: 'string', 'x-quillet': { widget: 'richtext' } },
        },
      }),
    ).toBeNull()
  })

  it('keeps a template on text, and its placeholders on a template', () => {
    const withGreeting = (greeting: Record<string, unknown>) =>
      validateSchemaDocument({ type: 'object', properties: { greeting } })

    expect(
      withGreeting({ type: 'string', 'x-quillet': { widget: 'template', placeholders: ['name'] } }),
    ).toBeNull()
    expect(withGreeting({ type: 'string', 'x-quillet': { widget: 'template' } })).toBeNull()
    expect(withGreeting({ type: 'number', 'x-quillet': { widget: 'template' } })).toEqual({
      'content.properties.greeting.x-quillet': TEMPLATE_NEEDS_STRING,
    })
    expect(withGreeting({ type: 'string', 'x-quillet': { placeholders: ['a'] } })).toEqual({
      'content.properties.greeting.x-quillet.placeholders': PLACEHOLDERS_NEED_WIDGET,
    })
    expect(
      withGreeting({ type: 'string', 'x-quillet': { widget: 'template', placeholders: ['1bad'] } }),
    ).toEqual({
      'content.properties.greeting.x-quillet.placeholders.0': PLACEHOLDER_NAME_INVALID,
    })
    expect(
      withGreeting({
        type: 'string',
        'x-quillet': { widget: 'template', placeholders: ['a', 'a'] },
      }),
    ).toEqual({ 'content.properties.greeting.x-quillet.placeholders.1': listedTwice('a') })
    expect(
      withGreeting({
        type: 'string',
        'x-quillet': {
          widget: 'template',
          placeholders: Array.from({ length: 21 }, (_, index) => `p${index}`),
        },
      }),
    ).toEqual({ 'content.properties.greeting.x-quillet.placeholders': placeholdersAtMost(20) })
  })

  it('lets a plural define its own forms, on an object, with placeholders of its own', () => {
    const withItems = (items: Record<string, unknown>) =>
      validateSchemaDocument({ type: 'object', properties: { items } })
    const plural = { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } }

    expect(withItems(plural)).toBeNull()
    expect(withItems({ type: 'object', 'x-quillet': { widget: 'plural' } })).toBeNull()
    expect(withItems({ ...plural, properties: { one: { type: 'string' } } })).toEqual({
      'content.properties.items.x-quillet':
        'A plural field defines its own forms: remove properties.',
    })
    expect(withItems({ ...plural, required: ['other'] })).toEqual({
      'content.properties.items.x-quillet':
        'A plural field defines its own forms: remove required.',
    })
    expect(withItems({ ...plural, additionalProperties: false })).toEqual({
      'content.properties.items.x-quillet':
        'A plural field defines its own forms: remove additionalProperties.',
    })
    expect(withItems({ ...plural, required: ['other'], additionalProperties: false })).toEqual({
      'content.properties.items.x-quillet': pluralDefinesItsShape('required'),
    })
    expect(withItems({ type: 'string', 'x-quillet': { widget: 'plural' } })).toEqual({
      'content.properties.items.x-quillet': WIDGET_NEEDS_OBJECT,
    })
    expect(
      withItems({ type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['n', 'n'] } }),
    ).toEqual({ 'content.properties.items.x-quillet.placeholders.1': listedTwice('n') })
  })

  it('refuses a default on a plural, whose forms depend on the locale', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          items: {
            type: 'object',
            'x-quillet': { widget: 'plural' },
            default: { one: 'item', other: 'items' },
          },
        },
      }),
    ).toEqual({ 'content.properties.items.default': NO_DEFAULT_HERE })
  })

  it('holds a template’s default to its placeholders', () => {
    const withDefault = (value: unknown, placeholders?: string[]) =>
      validateSchemaDocument({
        type: 'object',
        properties: {
          greeting: {
            type: 'string',
            'x-quillet': { widget: 'template', ...(placeholders ? { placeholders } : {}) },
            default: value,
          },
        },
      })

    expect(withDefault('Hi {{ name }}', ['name'])).toBeNull()
    expect(withDefault('Hi', ['name'])).toEqual({
      'content.properties.greeting.default': 'Use exactly these placeholders: {{ name }}.',
    })
    expect(withDefault('Hi {{ name }}')).toEqual({
      'content.properties.greeting.default': 'This text takes no placeholders.',
    })
    expect(withDefault('Hi \\{{ name }}')).toBeNull()
    // Not text at all is the schema's own refusal, said once.
    expect(withDefault(7, ['name'])).toEqual({
      'content.properties.greeting.default': BAD_DEFAULT,
    })
  })

  it('keeps a placeholder name to 64 characters', () => {
    const withName = (name: string) =>
      validateSchemaDocument({
        type: 'object',
        properties: {
          greeting: { type: 'string', 'x-quillet': { widget: 'template', placeholders: [name] } },
        },
      })

    expect(withName('a'.repeat(64))).toBeNull()
    expect(withName('a'.repeat(65))).toEqual({
      'content.properties.greeting.x-quillet.placeholders.0': PLACEHOLDER_NAME_INVALID,
    })
  })

  it('keeps `accept` and `maxBytes` on a field that holds a file', () => {
    for (const widget of ['image', 'video', 'file'] as const) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: {
            asset: {
              type: 'object',
              'x-quillet': { widget, accept: ['image/png'], maxBytes: 1024 },
            },
          },
        }),
      ).toBeNull()
    }

    // Everywhere else the two say nothing the dashboard can honour: a `link`
    // holds a key or a URL, `richtext` holds prose, and a group holds fields.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { more: { type: 'object', 'x-quillet': { widget: 'link', accept: ['a/b'] } } },
      }),
    ).toEqual({ 'content.properties.more.x-quillet.accept': fileSettingNeedsWidget('accept') })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { body: { type: 'string', 'x-quillet': { widget: 'richtext', maxBytes: 10 } } },
      }),
    ).toEqual({
      'content.properties.body.x-quillet.maxBytes': fileSettingNeedsWidget('maxBytes'),
    })

    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          specs: {
            type: 'object',
            'x-quillet': { accept: ['a/b'], maxBytes: 10 },
            properties: { weight: { type: 'string' } },
          },
        },
      }),
    ).toEqual({
      'content.properties.specs.x-quillet.accept': fileSettingNeedsWidget('accept'),
      'content.properties.specs.x-quillet.maxBytes': fileSettingNeedsWidget('maxBytes'),
    })

    // The root is not a field either.
    expect(
      validateSchemaDocument({
        type: 'object',
        'x-quillet': { maxBytes: 10 },
        properties: { headline: { type: 'string' } },
      }),
    ).toEqual({ 'content.x-quillet.maxBytes': fileSettingNeedsWidget('maxBytes') })

    // Nor is a plain leaf with no widget at all.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { accept: ['a/b'] } } },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.accept': fileSettingNeedsWidget('accept') })
  })

  it('says what an `accept` entry and a `maxBytes` may be', () => {
    // The MIME grammar the picker hands `GET /assets?mime=` straight over as
    // its filter (file storage §5.3): a full type, or a family.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          hero: {
            type: 'object',
            'x-quillet': { widget: 'image', accept: ['image/*', 'image/svg+xml'], maxBytes: 1 },
          },
        },
      }),
    ).toBeNull()

    const at = (property: unknown): unknown =>
      validateSchemaDocument({ type: 'object', properties: { p: property } })

    expect(at({ type: 'object', 'x-quillet': { widget: 'file', accept: ['png'] } })).toEqual({
      'content.properties.p.x-quillet.accept.0': ACCEPT_IS_A_MIME_TYPE,
    })
    expect(at({ type: 'object', 'x-quillet': { widget: 'file', accept: [] } })).toEqual({
      'content.properties.p.x-quillet.accept': ACCEPT_NEEDS_ONE,
    })
    expect(
      at({
        type: 'object',
        'x-quillet': { widget: 'file', accept: Array.from({ length: 21 }, () => 'image/png') },
      }),
    ).toEqual({ 'content.properties.p.x-quillet.accept': acceptAtMost(MAX_ACCEPT_ENTRIES) })
    expect(at({ type: 'object', 'x-quillet': { widget: 'file', maxBytes: 0 } })).toEqual({
      'content.properties.p.x-quillet.maxBytes': MAX_BYTES_AT_LEAST_ONE,
    })
    expect(at({ type: 'object', 'x-quillet': { widget: 'file', maxBytes: 1.5 } })).toEqual({
      'content.properties.p.x-quillet.maxBytes': MAX_BYTES_IS_WHOLE,
    })
  })

  it('names the formats it knows, and says what each one stores', () => {
    // The allow-list the engine registers, refused at the *gate* now rather
    // than at compile: a format nothing validates is a rule that silently
    // never runs, and the author is the person holding it.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          on: { type: 'string', format: 'date' },
          at: { type: 'string', format: 'date-time' },
          site: { type: 'string', format: 'uri' },
          mail: { type: 'string', format: 'email' },
          // Accepted by the API and not written by the builder: they make a
          // schema form-editable but not buildable (§3.7).
          clock: { type: 'string', format: 'time' },
          id: { type: 'string', format: 'uuid' },
        },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { host: { type: 'string', format: 'hostname' } },
      }),
    ).toEqual({ 'content.properties.host.format': FORMAT_CHOICES })
  })

  it('accepts translatable on any property and inside an array', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sku: { type: 'string', 'x-quillet': { translatable: false } },
          sizes: {
            type: 'array',
            items: { type: 'string', 'x-quillet': { translatable: false } },
          },
        },
      }),
    ).toBeNull()
  })

  it('measures a default against the property that carries it', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', maxLength: 3, default: 'toolong' } },
      }),
    ).toEqual({ 'content.properties.headline.default': BAD_DEFAULT })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', maxLength: 30, default: 'Hello' } },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero' }, default: {} } },
      }),
    ).toEqual({ 'content.properties.hero.default': NO_DEFAULT_HERE })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: { type: 'array', items: { oneOf: [{ $ref: 'hero' }] }, default: [] },
        },
      }),
    ).toEqual({ 'content.properties.sections.default': NO_DEFAULT_HERE })
  })

  it('keeps the shared validator from holding on to a refused schema body', () => {
    // `verbose` belongs to the compile path, where `humanise` reads a failed
    // `oneOf`'s branches off the node ajv attached. On *this* instance — one
    // per process, for every project on the pod — it would mean the last
    // schema anybody got wrong stayed reachable through `ajv.errors` until the
    // next call, and this path quotes ajv's `message` into a 422 besides.
    expect(
      validateSchemaDocument({ type: 'object', properties: { x: { type: 'nope' } } }),
    ).not.toBeNull()
    const errors = metaValidator().errors ?? []
    expect(errors.length).toBeGreaterThan(0)
    for (const error of errors) {
      expect(error).not.toHaveProperty('data')
      expect(error).not.toHaveProperty('schema')
      expect(error).not.toHaveProperty('parentSchema')
    }
  })

  it('keeps the default check from teaching the shared validator anything', () => {
    // `metaValidator()` is one instance for the whole process, and compiling a
    // property to measure its default both caches the compiled copy and
    // registers it under every `$id` inside it. Anything left behind is growth
    // driven by *rejected* requests from any project on the pod, for the life
    // of the process — so the measurement is what it holds, before and after.
    validateSchemaDocument({ type: 'object', properties: {} })
    const before = sharedValidator()

    // A plain bad default, twice: the compiled copy must be taken back out of
    // the cache, and the verdict must not depend on having been asked before.
    const plain = (): unknown => ({
      type: 'object',
      properties: { x: { type: 'string', maxLength: 3, default: 'toolong' } },
    })
    for (let attempt = 1; attempt <= 2; attempt++) {
      expect(validateSchemaDocument(plain())).toEqual({
        'content.properties.x.default': BAD_DEFAULT,
      })
    }

    // An `$id` at the top of the property: `removeSchema` reads it and undoes
    // the registration.
    const topLevel = (): unknown => ({
      type: 'object',
      properties: { x: { $id: 'hero', type: 'string', maxLength: 3, default: 'toolong' } },
    })
    // A nested one: `removeSchema` never sees it, so the property must not be
    // compiled at all — `SCHEMA_ID` is already telling the author about it, and
    // a second sentence about the default is a second message about one mistake.
    const nested = (): unknown => ({
      type: 'object',
      properties: {
        address: {
          type: 'object',
          properties: { city: { $id: 'cta', type: 'string' } },
          default: { city: 'Berlin' },
        },
      },
    })
    for (let attempt = 1; attempt <= 2; attempt++) {
      expect(validateSchemaDocument(topLevel())).toEqual({
        'content.properties.x.$id': SCHEMA_ID,
      })
      expect(validateSchemaDocument(nested())).toEqual({
        'content.properties.address.properties.city.$id': SCHEMA_ID,
      })
    }

    expect(sharedValidator()).toEqual(before)
  })

  it('refuses a property that is both a reference and a widget', () => {
    // Two contradictory instructions for one control: the dashboard would have
    // to guess between a Reference picker and a media field (§3.8).
    for (const widget of ['image', 'link', 'video', 'file']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { hero: { type: 'object', 'x-quillet': { ref: 'hero', widget } } },
        }),
      ).toEqual({ 'content.properties.hero.x-quillet': refOrWidget(widget) })
    }
  })

  it('reads the refusal aloud, article and all', () => {
    // The sentence is shown to a person, so it takes the article the widget
    // needs rather than a fixed `a`.
    expect(refOrWidget('image')).toBe('A field is either a reference or an image field, not both.')
    for (const widget of ['richtext', 'code', 'video', 'link', 'file']) {
      expect(refOrWidget(widget)).toBe(
        `A field is either a reference or a ${widget} field, not both.`,
      )
    }
  })

  it('keeps translatable on a field, not on the component', () => {
    // §8.1 places the flag on "any property". The root is not a property, and
    // §5 gives it no meaning there, so a root flag is a whole component somebody
    // meant to mark one field of.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string' } },
        'x-quillet': { order: ['headline'], translatable: false },
      }),
    ).toEqual({ 'content.x-quillet': TRANSLATABLE_IS_FIELD })
  })

  it('keeps a plural on a field, not on the component', () => {
    // A component's root is never merged as one value, so a plural there would
    // be checked by nothing and fall back form by form.
    expect(
      validateSchemaDocument({
        type: 'object',
        'x-quillet': { widget: 'plural', placeholders: ['count'] },
      }),
    ).toEqual({ 'content.x-quillet': PLURAL_IS_FIELD })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          items: { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } },
        },
      }),
    ).toBeNull()
  })

  it('keeps a plural written in each locale, never shared from the default one', () => {
    const plural = { type: 'object', 'x-quillet': { widget: 'plural', placeholders: ['count'] } }
    const withItems = (items: Record<string, unknown>) =>
      validateSchemaDocument({ type: 'object', properties: { items } })
    const marked = (translatable: unknown) => ({
      ...plural,
      'x-quillet': { ...plural['x-quillet'], translatable },
    })

    expect(withItems(marked(false))).toEqual({
      'content.properties.items.x-quillet.translatable': PLURAL_IS_TRANSLATED,
    })
    expect(PLURAL_IS_TRANSLATED).toBe(
      'A plural field is written in each locale: remove translatable.',
    )
    // Wherever the plural sits: the flag means nothing a plural can honour.
    expect(withItems({ type: 'array', items: marked(false) })).toEqual({
      'content.properties.items.items.x-quillet.translatable': PLURAL_IS_TRANSLATED,
    })
    expect(withItems(marked(true))).toBeNull()
    expect(withItems(plural)).toBeNull()
    // A template's one text is shared as any other text is.
    expect(
      withItems({
        type: 'string',
        'x-quillet': { widget: 'template', placeholders: ['count'], translatable: false },
      }),
    ).toBeNull()
  })

  it('keeps a plural out of a group that is not translatable, which shares every field in it', () => {
    const plural = { type: 'object', 'x-quillet': { widget: 'plural' } }
    const group = (translatable: unknown, inside: Record<string, unknown>) => ({
      type: 'object',
      properties: {
        meta: {
          type: 'object',
          ...(translatable === undefined ? {} : { 'x-quillet': { translatable } }),
          properties: inside,
        },
      },
    })

    expect(validateSchemaDocument(group(false, { items: plural }))).toEqual({
      'content.properties.meta.properties.items.x-quillet.widget': PLURAL_INSIDE_SHARED,
    })
    expect(PLURAL_INSIDE_SHARED).toBe(
      'A plural field cannot sit inside a field that is not translatable.',
    )
    // Any depth: the flag is inherited by every field below the group.
    expect(
      validateSchemaDocument(
        group(false, { deeper: { type: 'object', properties: { items: plural } } }),
      ),
    ).toEqual({
      'content.properties.meta.properties.deeper.properties.items.x-quillet.widget':
        PLURAL_INSIDE_SHARED,
    })
    expect(validateSchemaDocument(group(true, { items: plural }))).toBeNull()
    expect(validateSchemaDocument(group(undefined, { items: plural }))).toBeNull()
    // A list merges whole and falls back whole, so a plural in one is not shared.
    expect(
      validateSchemaDocument(group(false, { list: { type: 'array', items: plural } })),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { list: { type: 'array', items: plural } },
      }),
    ).toBeNull()
  })

  it('takes only `true` for singleton', () => {
    for (const singleton of [false, 'yes']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { headline: { type: 'string' } },
          'x-quillet': { order: ['headline'], singleton },
        }),
      ).toEqual({ 'content.x-quillet.singleton': 'Leave singleton out unless it is true.' })
    }
  })

  it('reserves `_component` as an author’s property, at any depth', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { _component: { type: 'string' } },
      }),
    ).toEqual({ 'content.properties._component': COMPONENT_RESERVED })
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          address: { type: 'object', properties: { _component: { type: 'string' } } },
        },
      }),
    ).toEqual({
      'content.properties.address.properties._component': COMPONENT_RESERVED,
    })
  })

  it('lets a block list name components and nothing else', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: {
            type: 'array',
            items: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] },
            maxItems: 20,
          },
        },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: {
            type: 'array',
            items: { oneOf: [{ $ref: 'hero' }, { type: 'object', properties: {} }] },
          },
        },
      }),
    ).toEqual({ 'content.properties.sections.items.oneOf.1': BLOCKS_BY_NAME })
    // A pointer is not a component name, and neither is a `$ref` with siblings.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          sections: { type: 'array', items: { oneOf: [{ $ref: '#/$defs/x' }] }, $defs: {} },
        },
      }),
    ).toEqual({
      'content.properties.sections.items.oneOf.0': BLOCKS_BY_NAME,
      // And the pointer itself, which is no longer a reference this API reads.
      'content.properties.sections.items.oneOf.0.$ref': BAD_REF,
    })
  })

  it('holds the same rule for a `oneOf` in any position, not only a list', () => {
    // Wherever it sits, a `oneOf` the walk cannot read the branches of is a
    // shape nothing downstream can honour: the sanitiser, the link check, the
    // reference typing and the group check all stop at it, silently. Refused
    // here instead, with the sentence a block list already gets (§4.2, an
    // orchestrator ruling).
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          pick: {
            oneOf: [
              { type: 'object', properties: { prose: { type: 'string' } } },
              { type: 'object', properties: { n: { type: 'number' } } },
            ],
          },
        },
      }),
    ).toEqual({
      'content.properties.pick.oneOf.0': BLOCKS_BY_NAME,
      'content.properties.pick.oneOf.1': BLOCKS_BY_NAME,
    })

    // A `oneOf` of components in property position is still a shape the walk
    // reads, so it stays legal — one slot that is one of several components.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { pick: { oneOf: [{ $ref: 'hero' }, { $ref: 'cta' }] } },
      }),
    ).toBeNull()

    // Nested anywhere: `$defs`, `allOf`, a property of a group.
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { box: { $ref: '#/$defs/box' } },
        $defs: { box: { oneOf: [{ type: 'string' }, { type: 'number' }] } },
      }),
    ).toEqual({
      'content.$defs.box.oneOf.0': BLOCKS_BY_NAME,
      'content.$defs.box.oneOf.1': BLOCKS_BY_NAME,
      'content.properties.box.$ref': BAD_REF,
    })
  })

  it('accepts a page component with roles on its fields', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        title: 'Landing page',
        properties: {
          headline: { type: 'string', 'x-quillet': { role: 'heading' } },
          blurb: { type: 'string', 'x-quillet': { widget: 'textarea', role: 'body' } },
        },
        'x-quillet': { page: true, order: ['headline', 'blurb'] },
      }),
    ).toBeNull()
  })

  it('takes only `true` for page', () => {
    for (const page of [false, 'yes']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { headline: { type: 'string' } },
          'x-quillet': { order: ['headline'], page },
        }),
      ).toEqual({ 'content.x-quillet.page': 'Leave page out unless it is true.' })
    }
  })

  it('names the roles it knows', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { role: 'title' } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.role': ROLE_CHOICES })
  })

  it('keeps page at the root', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { page: true } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.page': PAGE_IS_ROOT })
  })

  it('keeps role off the root', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string' } },
        'x-quillet': { order: ['headline'], role: 'heading' },
      }),
    ).toEqual({ 'content.x-quillet.role': ROLE_IS_FIELD })
  })

  it('wants a text field for heading, eyebrow and body', () => {
    for (const role of ['heading', 'eyebrow', 'body']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { count: { type: 'number', 'x-quillet': { role } } },
          'x-quillet': { order: ['count'] },
        }),
      ).toEqual({ 'content.properties.count.x-quillet.role': roleNeedsText(role) })
    }
  })

  it('wants a file field for media', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { headline: { type: 'string', 'x-quillet': { role: 'media' } } },
        'x-quillet': { order: ['headline'] },
      }),
    ).toEqual({ 'content.properties.headline.x-quillet.role': ROLE_MEDIA_NEEDS_FILE })
  })

  it('takes media on each of the three file widgets', () => {
    for (const widget of ['image', 'video', 'file']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { art: { type: 'object', 'x-quillet': { widget, role: 'media' } } },
          'x-quillet': { order: ['art'] },
        }),
      ).toBeNull()
    }
  })

  it('takes action on a link, and on a uri string', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { cta: { type: 'object', 'x-quillet': { widget: 'link', role: 'action' } } },
        'x-quillet': { order: ['cta'] },
      }),
    ).toBeNull()
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { href: { type: 'string', format: 'uri', 'x-quillet': { role: 'action' } } },
        'x-quillet': { order: ['href'] },
      }),
    ).toBeNull()
  })

  it('refuses action on a plain string', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { label: { type: 'string', 'x-quillet': { role: 'action' } } },
        'x-quillet': { order: ['label'] },
      }),
    ).toEqual({ 'content.properties.label.x-quillet.role': ROLE_ACTION_NEEDS_LINK })
  })

  it('wants a group for seo', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: { seo: { type: 'string', 'x-quillet': { role: 'seo' } } },
        'x-quillet': { order: ['seo'] },
      }),
    ).toEqual({ 'content.properties.seo.x-quillet.role': ROLE_SEO_NEEDS_GROUP })
  })

  it('takes seo on a group', () => {
    expect(
      validateSchemaDocument({
        type: 'object',
        properties: {
          seo: {
            type: 'object',
            properties: { title: { type: 'string' } },
            'x-quillet': { role: 'seo' },
          },
        },
        'x-quillet': { order: ['seo'] },
      }),
    ).toBeNull()
  })

  it('takes meta and hidden on any field', () => {
    for (const role of ['meta', 'hidden']) {
      expect(
        validateSchemaDocument({
          type: 'object',
          properties: { count: { type: 'number', 'x-quillet': { role } } },
          'x-quillet': { order: ['count'] },
        }),
      ).toBeNull()
    }
  })
})
