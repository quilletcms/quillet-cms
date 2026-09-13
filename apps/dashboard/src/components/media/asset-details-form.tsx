import { z } from 'zod'
import { useUpdateAsset, type AssetView } from '@/api/hooks/assets'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'

/**
 * What the alt text is for, said where it is written.
 *
 * Alt text is an accessibility feature, and a field labelled "Alt text" with
 * nothing under it is a field most people fill in with the filename. The
 * second sentence is the half that is usually missing: leaving it empty is a
 * decision a decorative image is entitled to, not a box left unticked.
 */
const ALT_HELP =
  'Describes the image to someone who cannot see it. Leave it empty for a decorative image.'

/** The API's own bounds, refused here first so the sentence arrives without a round trip. */
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200, 'Use at most 200 characters.'),
  alt: z.string().max(500, 'Use at most 500 characters.'),
})

/**
 * The two things about a file that can change (spec §9.3): what it is called
 * and what it shows. Everything else on the sheet is read-only, because the
 * bytes are immutable and so is what describes them.
 *
 * The name the API *stored* is what comes back into the field, never the one
 * that was typed: §3.1 normalises a name on the way in — NFC, no path, one
 * space between words — and a field still showing `Site  logo` after the
 * server saved `Site logo` is a screen disagreeing with what delivery serves.
 * So the save resets the form from the response rather than from the values
 * it sent, which is also what puts `Save` back out of reach.
 *
 * An empty alt is sent as `null` — "decorative", which the help text says —
 * and never as `""`, which the API would store as an alt of nothing.
 */
export function AssetDetailsForm({ slug, asset }: { slug: string; asset: AssetView }) {
  const update = useUpdateAsset(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: asset.name, alt: asset.alt ?? '' },
    mutate: (values) =>
      update.mutateAsync({
        id: asset.id,
        body: { name: values.name, alt: values.alt.trim() === '' ? null : values.alt },
      }),
    onSuccess: (saved) => {
      form.reset({ name: saved.name, alt: saved.alt ?? '' })
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input {...field} aria-required="true" />}
      </Field>
      <Field control={form.control} name="alt" label="Alt text" help={ALT_HELP}>
        {(field) => <Textarea {...field} rows={3} />}
      </Field>
      <div>
        <Button type="submit" size="sm" disabled={!form.formState.isDirty || pending}>
          Save
        </Button>
      </div>
    </ApiForm>
  )
}
