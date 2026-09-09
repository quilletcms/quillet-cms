import { z } from 'zod'
import { FieldValidationException, zodToFields } from '../src/common/errors/field-error'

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
