import { useState } from 'react'
import {
  useForm,
  type DefaultValues,
  type FieldValues,
  type Path,
  type Resolver,
} from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import type { z } from 'zod'
import { isApiError } from '@/api/errors'
import { copy } from '@/lib/copy'

/**
 * `z.ZodType<V, V>` — parsed and unparsed alike — because a form's inputs hold
 * exactly the values it submits. A schema that transforms on the way through
 * (`.default()`, `.transform()`, `z.coerce`) would make the two differ, and
 * `V` would stop describing what the fields contain.
 */
interface Options<V extends FieldValues> {
  schema: z.ZodType<V, V>
  defaultValues: DefaultValues<V>
  mutate: (values: V) => Promise<unknown>
  onSuccess?: () => void
}

/**
 * A form whose failures come from the API.
 *
 * The whole point is where a message lands (spec §9.3). A `422` names the input
 * it is about, so its message belongs under that input and nowhere else — a
 * banner saying "Could not save" above a form that already highlights the
 * offending field is noise. Everything the form cannot place — a `403` about
 * the folder, a message keyed to a field this form does not render — becomes
 * the banner, because a message with no home is still a message the person
 * needs to read.
 */
export function useApiForm<V extends FieldValues>({
  schema,
  defaultValues,
  mutate,
  onSuccess,
}: Options<V>) {
  const form = useForm<V>({
    // `zodResolver`'s overloads infer from a concrete schema; behind this
    // generic they fall back to the `FieldValues` bound, so the cast hands
    // back the type the call site already pinned down.
    resolver: zodResolver(schema) as unknown as Resolver<V>,
    defaultValues,
    mode: 'onSubmit',
  })
  const [banner, setBanner] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const submit = form.handleSubmit(async (values) => {
    setBanner(null)
    setPending(true)
    try {
      await mutate(values)
      onSuccess?.()
    } catch (err) {
      setBanner(placeErrors(err, form.setError, Object.keys(form.getValues())))
    } finally {
      // In `finally`, so a throw on the way out never leaves a submit button
      // disabled with no way back.
      setPending(false)
    }
  })

  return { form, submit, banner, pending }
}

/**
 * Files each field message under its input and returns whatever is left over as
 * the banner text, or `null` when nothing is left over.
 */
function placeErrors<Values extends FieldValues>(
  err: unknown,
  setError: (path: Path<Values>, error: { type: string; message: string }) => void,
  formPaths: string[],
): string | null {
  if (!isApiError(err)) return copy.somethingWentWrong
  if (!err.hasFieldErrors) return err.message

  const known = new Set(formPaths)
  const orphans: string[] = []
  for (const [path, message] of Object.entries(err.fields)) {
    // `items.0.title` belongs to the form iff `items` does; react-hook-form
    // resolves the rest of the path itself.
    if (known.has(path.split('.')[0])) setError(path as Path<Values>, { type: 'server', message })
    else orphans.push(message)
  }
  // With every message placed there is nothing left to say at the top: the
  // envelope's own `message` is a summary of what the inputs already show.
  return orphans.length > 0 ? orphans.join(' ') : null
}
