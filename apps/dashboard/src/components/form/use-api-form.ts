import { useState } from 'react'
import { useForm, type DefaultValues, type FieldValues, type Path } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import type { z } from 'zod'
import { isApiError } from '@/api/errors'
import { copy } from '@/lib/copy'

/**
 * Two value types, because a form's inputs and its payload are not the same
 * thing. `TIn` is what the fields hold — a text input holds a string even when
 * the API wants a number or a list. `TOut` is what the schema parses that into,
 * and it is what gets sent. A schema without a transform makes them identical
 * and both infer from the same `z.object(…)`.
 */
interface Options<TIn extends FieldValues, TOut, TResult> {
  schema: z.ZodType<TOut, TIn>
  defaultValues: DefaultValues<TIn>
  /**
   * The save itself. Whatever it resolves with is handed to `onSuccess` —
   * `TResult` is inferred from here, so a caller that returns nothing gets an
   * `onSuccess` that takes nothing to ignore.
   */
  mutate: (values: TOut) => Promise<TResult>
  /**
   * What happens *because* the save landed, given what the API answered with.
   *
   * The argument is the point: a created project knows its slug only from the
   * response, and a freshly minted key's secret exists nowhere else at all. A
   * callback that could not see it would leave every such form stashing the
   * response in a ref on the way past.
   *
   * May be async: it is awaited, so a rejection is caught and reported the
   * same way a throw is, rather than escaping as an unhandled rejection.
   */
  onSuccess?: (result: TResult) => void | Promise<void>
  /**
   * A chance to rewrite a 422's field messages before they are placed.
   *
   * The new-schema dialog needs it: it renders an input the API knows by
   * another name — it asks for a *name* and the API refuses a *key* — and the
   * message has to arrive under the input the person typed into. Whatever is
   * left is placed and, if it cannot be, becomes the banner.
   *
   * Not how the document editor takes `content.<path>` out of a refusal: that
   * one never reaches a form at all. `useDocumentDraft.save` is inside the
   * `mutate` this form calls, so it keeps the body's problems and rethrows what
   * is left — which is the only shape that works when the same 422 has
   * something to say about the title as well.
   */
  fields?: (fields: Record<string, string>) => Record<string, string>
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
export function useApiForm<TIn extends FieldValues, TOut, TResult = unknown>({
  schema,
  defaultValues,
  mutate,
  onSuccess,
  fields,
}: Options<TIn, TOut, TResult>) {
  // The three-parameter form: the form state is typed as what the fields hold,
  // and `handleSubmit` hands the callback what the schema parsed. `unknown` is
  // the context — this hook has no use for react-hook-form's context slot.
  const form = useForm<TIn, unknown, TOut>({
    resolver: zodResolver<TIn, unknown, TOut>(schema),
    defaultValues,
    mode: 'onSubmit',
  })
  const [banner, setBanner] = useState<string | null>(null)
  const [pending, setPending] = useState(false)

  const submit = form.handleSubmit(async (values) => {
    setBanner(null)
    setPending(true)
    let result: TResult
    try {
      result = await mutate(values)
    } catch (err) {
      setBanner(placeErrors<TIn>(err, form.setError, Object.keys(form.getValues()), fields))
      return
    } finally {
      // In `finally`, so a throw on the way out never leaves a submit button
      // disabled with no way back.
      setPending(false)
    }
    // Outside the `catch` above, because `onSuccess` navigates or invalidates
    // a query — work that happens *because* the save succeeded. A failure in
    // it is not a failed save, and putting it in the banner would tell the
    // person their change was lost when the server already has it.
    //
    // And caught, because the save landed: this submit resolves. A throw on
    // the way out would otherwise be an unhandled rejection off a `<form
    // onSubmit>` nobody awaits — and it is still a bug, so it is handed to
    // `reportError`, which is how the console and `window.onerror` hear of a
    // failure that must not become a rejection. Awaited, so an async callback
    // that rejects is the same case and not a way around it.
    try {
      await onSuccess?.(result)
    } catch (error) {
      reportError(error)
    }
  })

  return { form, submit, banner, pending }
}

/**
 * The key a root-level refusal arrives under: a body refused as a whole — an
 * array where an object belongs, a header the API could not have issued. Not a
 * path into any request, so it can never name an input.
 */
const FORM = '_form'

/**
 * Files each field message under its input and returns whatever is left over as
 * the banner text, or `null` when nothing is left over.
 */
function placeErrors<Values extends FieldValues>(
  err: unknown,
  setError: (path: Path<Values>, error: { type: string; message: string }) => void,
  formPaths: string[],
  rewrite?: (fields: Record<string, string>) => Record<string, string>,
): string | null {
  if (!isApiError(err)) return copy.somethingWentWrong
  if (!err.hasFieldErrors) return err.message

  // The caller's chance to rename a path or take one away entirely. An empty
  // result means it took them all, which is the same as every message having
  // been placed: there is nothing left for the banner to say.
  const messages = rewrite ? rewrite(err.fields) : err.fields

  // A refusal of the body as a whole leads the banner, whatever order the
  // envelope listed it in: it is the headline, and the orphans follow it. Never
  // offered to `setError` — no form has an input called `_form`, and a message
  // about the whole body belongs above the fields (spec §9.2).
  const { [FORM]: formMessage, ...rest } = messages
  const orphans: string[] = formMessage === undefined ? [] : [formMessage]

  const known = new Set(formPaths)
  for (const [path, message] of Object.entries(rest)) {
    // `items.0.title` belongs to the form iff `items` does; react-hook-form
    // resolves the rest of the path itself.
    if (known.has(path.split('.')[0])) setError(path as Path<Values>, { type: 'server', message })
    else orphans.push(message)
  }
  // With every message placed there is nothing left to say at the top: the
  // envelope's own `message` is a summary of what the inputs already show.
  return orphans.length > 0 ? orphans.join(' ') : null
}
