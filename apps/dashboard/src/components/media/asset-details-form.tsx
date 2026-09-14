import { Controller } from 'react-hook-form'
import { z } from 'zod'
import { useUpdateAsset, type AssetView } from '@/api/hooks/assets'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { VisibilityToggle } from './visibility-toggle'

/**
 * What the alt text is for, said where it is written (spec §9.3).
 *
 * Alt text is an accessibility feature, and a field labelled "Alt text" with
 * nothing under it is a field most people fill in with the filename. The
 * second sentence is the half that is usually missing: leaving it empty is a
 * decision a decorative image is entitled to, not a box left unticked.
 *
 * The first sentence varies by family and the second does not. The spec words
 * this field for an image, which is what alt text is mostly for — but the API
 * takes an `alt` on *any* asset and delivery inlines it on any inlined object,
 * so the field is drawn for a PDF and a font too, and asking somebody to
 * "describe the image" for a `font/woff2` is the screen telling them to do
 * something meaningless. Keeping the field rather than hiding it for
 * non-images is the other half of that: an `alt` already stored on one would
 * otherwise be uneditable and unclearable from the only screen that edits it.
 */
function altHelp(mime: string): string {
  const what = mime.startsWith('image/') ? 'image' : 'file'
  return `Describes the ${what} to someone who cannot see it. Leave it empty for a decorative image.`
}

/**
 * What a flip to private cannot undo, said before it is saved rather than
 * discovered afterwards.
 *
 * A public file has been served for a year with `immutable`, so a CDN edge or a
 * browser already holding those bytes may go on serving them for months, and
 * nothing this API does can recall them. The origin does stop answering at
 * once, which is the half that is true — and saying only that half would be the
 * screen making a promise the system does not keep.
 */
const RETRACTION_WARNING =
  'The link stops working straight away, but cached copies — in a CDN, or in ' +
  'someone’s browser — may stay readable for up to a year. Upload a file as ' +
  'private from the start if that matters.'

/** The API's own bounds, refused here first so the sentence arrives without a round trip. */
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200, 'Use at most 200 characters.'),
  alt: z.string().max(500, 'Use at most 500 characters.'),
  visibility: z.enum(['public', 'private']),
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
    defaultValues: { name: asset.name, alt: asset.alt ?? '', visibility: asset.visibility },
    mutate: (values) =>
      update.mutateAsync({
        id: asset.id,
        body: {
          name: values.name,
          alt: values.alt.trim() === '' ? null : values.alt,
          visibility: values.visibility,
        },
      }),
    onSuccess: (saved) => {
      form.reset({ name: saved.name, alt: saved.alt ?? '', visibility: saved.visibility })
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input {...field} aria-required="true" />}
      </Field>
      <Field control={form.control} name="alt" label="Alt text" help={altHelp(asset.mime)}>
        {(field) => <Textarea {...field} rows={3} />}
      </Field>
      {/* Not `Field`: it always renders a `<FieldLabel>`, and `VisibilityToggle`
          already renders its own `<label>` — two labels for one control is
          worse than none. `Controller` gives the same value/onChange without
          one, the way `NewKeyForm`'s self-labelling `kind` radios already do. */}
      <Controller
        control={form.control}
        name="visibility"
        render={({ field }) => (
          <VisibilityToggle id={field.name} value={field.value} onChange={field.onChange} />
        )}
      />
      {asset.visibility === 'public' && form.watch('visibility') === 'private' ? (
        <Alert variant="destructive">{RETRACTION_WARNING}</Alert>
      ) : null}
      <div>
        <Button type="submit" size="sm" disabled={!form.formState.isDirty || pending}>
          Save
        </Button>
      </div>
    </ApiForm>
  )
}
