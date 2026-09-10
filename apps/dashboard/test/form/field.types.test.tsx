import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { useForm } from 'react-hook-form'
import { Field } from '@/components/form/field'
import { Input } from '@/components/ui/input'

/**
 * This file is checked by `tsc`, not by an assertion.
 *
 * `Field`'s `T` is inferable only from `control` — `name: Path<T>` is a literal
 * being checked against `T`, never a source of it. If that prop is ever dropped
 * or widened, `T` collapses to `FieldValues`, `Path<T>` becomes `string`, and a
 * typo like `emial` compiles into a field that registers and silently never
 * submits. The `@ts-expect-error` below is the guard: TypeScript reports an
 * *unused* `@ts-expect-error` as an error of its own, so the day the typo starts
 * compiling is the day the build breaks.
 */
function TypoHarness() {
  const form = useForm({ defaultValues: { email: '' } })
  return (
    <>
      {/* @ts-expect-error — `emial` is not a path of `{ email: string }`. */}
      <Field control={form.control} name="emial" label="Typo">
        {(f) => <Input {...f} />}
      </Field>
      <Field control={form.control} name="email" label="Email">
        {(f) => <Input {...f} />}
      </Field>
    </>
  )
}

describe('Field types', () => {
  it('accepts a name the form has (and rejects one it does not, at compile time)', () => {
    render(<TypoHarness />)
    expect(screen.getByLabelText('Email')).toBeInTheDocument()
  })
})
