import { z } from 'zod'
import { FieldValidationException, FORM_FIELD, zodToFields } from '../src/common/errors/field-error'

describe('field-scoped errors', () => {
  it('renders a body the dashboard can attach to inputs', () => {
    const ex = new FieldValidationException(
      { email: 'Already registered.' },
      'Could not create the account.',
    )
    expect(ex.getStatus()).toBe(422)
    expect(ex.getResponse()).toEqual({
      error: 'validation_failed',
      message: 'Could not create the account.',
      fields: { email: 'Already registered.' },
    })
  })

  it('maps a zod error onto its fields', () => {
    const schema = z.object({ email: z.email(), name: z.string().min(1) })
    const result = schema.safeParse({ email: 'nope', name: '' })
    expect(zodToFields(result.error!)).toEqual({
      email: expect.stringContaining('email'),
      name: expect.any(String),
    })
  })

  it('uses the deepest path segment so nested fields still address one input', () => {
    const schema = z.object({ settings: z.object({ defaultLocale: z.string().min(2) }) })
    const result = schema.safeParse({ settings: { defaultLocale: '' } })
    expect(Object.keys(zodToFields(result.error!))).toEqual(['settings.defaultLocale'])
  })

  it('files a root-level issue under _form rather than dropping it', () => {
    const schema = z.array(z.string()).min(1, 'Send at least one.')
    const parsed = schema.safeParse([])
    expect(parsed.success).toBe(false)
    expect(zodToFields(parsed.error!)).toEqual({ [FORM_FIELD]: 'Send at least one.' })
  })

  it('files a scalar body sent where an object belongs under _form too', () => {
    const schema = z.object({ a: z.string() })
    const parsed = schema.safeParse('nope')
    expect(zodToFields(parsed.error!)).toEqual({ [FORM_FIELD]: expect.any(String) })
  })

  it('leaves a field-level issue where it is', () => {
    const schema = z.object({ name: z.string('Enter a name.') })
    const parsed = schema.safeParse({})
    expect(zodToFields(parsed.error!)).toEqual({ name: 'Enter a name.' })
  })

  it('files an unknown key of a strict object under that key', () => {
    const parsed = z
      .strictObject({ name: z.string() })
      .safeParse({ name: 'x', colour: 'red', size: 1 })
    expect(zodToFields(parsed.error!)).toEqual({ colour: 'Unknown field.', size: 'Unknown field.' })
  })

  it('keeps the first issue for a path, so the message does not flap', () => {
    const schema = z.object({
      slug: z
        .string()
        .min(5)
        .regex(/^[a-z]+$/),
    })
    const result = schema.safeParse({ slug: 'A' })
    // Two issues on `slug`; the earliest one wins.
    expect(result.error!.issues.filter((i) => i.path[0] === 'slug').length).toBeGreaterThan(1)
    expect(zodToFields(result.error!).slug).toBe(result.error!.issues[0].message)
  })
})
