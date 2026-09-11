import { describe, expect, it, vi } from 'vitest'

/**
 * How many validators have been built, counted by wrapping the library's own
 * constructor.
 *
 * A spy rather than a counter exported from the module under test: what this
 * test is about is the *cost* — a `structuredClone` and a walk of every schema
 * in the closure, then a compile — and the only honest evidence that it was not
 * paid is that the thing which pays it was not constructed.
 */
const built = vi.hoisted(() => ({ count: 0 }))

vi.mock('@cfworker/json-schema', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@cfworker/json-schema')>()
  class Counted extends actual.Validator {
    constructor(...args: ConstructorParameters<typeof actual.Validator>) {
      super(...args)
      built.count += 1
    }
  }
  return { ...actual, Validator: Counted }
})

// The setup file has already imported the validator module once, to warm the
// lazy chunk for every other test — through the real constructor, before the
// mock above existed. Reset, so this file's import is its own and counts.
vi.resetModules()
const { compileSchema, schemaProblems, validate } = await import('@/lib/schema-validate')

/**
 * A fresh body every time, because the cache is keyed on the object itself —
 * which is what a body out of the query cache is. Two tests sharing one literal
 * would be one test and one cache hit.
 */
const hero = () => ({
  type: 'object',
  properties: { title: { type: 'string' }, block: { $ref: 'block' } },
  required: ['title'],
})
const REFS = { block: { type: 'object', properties: { label: { type: 'string' } } } }

/**
 * The validator is built once per schema and closure, and run per keystroke.
 *
 * `document-editor.tsx` re-derives the problem list on every valid keystroke,
 * and building a validator means cloning and stripping `$id` from the bound
 * schema *and* from every schema it composes before the library compiles any of
 * it. That is the one per-keystroke cost the plan's performance checklist calls
 * out, and it depends on nothing that changes while somebody types.
 */
describe('compiling a schema', () => {
  it('builds one validator for two validations of the same schema and closure', () => {
    built.count = 0
    const compiled = compileSchema(hero(), REFS)

    expect(validate(compiled, { title: 'Hi' })).toEqual([])
    expect(validate(compiled, { title: 'Hi', block: { label: 1 } })).toEqual([
      { path: 'content.block.label', message: 'Must be a string.' },
    ])

    expect(built.count).toBe(1)
  })

  it('builds nothing again when asked for the same schema and closure twice', () => {
    built.count = 0
    const schema = hero()
    compileSchema(schema, REFS)
    compileSchema(schema, REFS)

    expect(built.count).toBe(1)
  })

  it('builds again for a different closure, which is a different set of rules', () => {
    built.count = 0
    const schema = hero()
    compileSchema(schema, REFS)
    compileSchema(schema, { block: { type: 'string' } })

    expect(built.count).toBe(2)
  })

  it('says the same thing the convenience wrapper does', () => {
    expect(validate(compileSchema(hero(), REFS), { block: {} })).toEqual(
      schemaProblems(hero(), { block: {} }, REFS),
    )
  })

  it('builds nothing at all for something that is not a schema', () => {
    built.count = 0
    expect(validate(compileSchema(null), { title: 'Hi' })).toEqual([])
    expect(built.count).toBe(0)
  })
})
