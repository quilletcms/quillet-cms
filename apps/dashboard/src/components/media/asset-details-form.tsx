import { useState, type FormEvent } from 'react'
import { Controller } from 'react-hook-form'
import { z } from 'zod'
import { useUpdateAsset, type AssetView } from '@/api/hooks/assets'
import { useFolders } from '@/api/hooks/folders'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Alert } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { FolderSelect } from './folder-select'
import { VisibilityConfirm } from './visibility-confirm'
import { VisibilityToggle, type AssetVisibility } from './visibility-toggle'

/**
 * What the description is for, said where it is written (spec §9.3).
 *
 * It is the alt text on the wire, and an accessibility feature — but "Alt
 * text" is a word from the markup rather than from the job, and a field
 * labelled that with nothing under it is a field most people fill in with the
 * filename. "Description" is what the rest of these screens now call it, and
 * the sentence below is what says which description this is: the file's own,
 * which every use of it inherits unless that use says otherwise. The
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

/**
 * That none of this belongs to one use of the file (spec §1).
 *
 * The sheet is opened from a tile, and a tile looks like a picture in a
 * library — so the form under it reads as the place to describe *this*
 * picture. It is not: the name, the description and the visibility are the
 * file's own, shared by every document in every environment that shows it. The
 * per-use description lives in the content field, and this sentence is what
 * tells somebody which of the two they are editing.
 */
const SHARED_HELP =
  'Name, description and visibility are shared by every use of this file, in every environment.'

/** The API's own bounds, refused here first so the sentence arrives without a round trip. */
const schema = z.object({
  name: z.string().trim().min(1, 'Enter a name.').max(200, 'Use at most 200 characters.'),
  alt: z.string().max(500, 'Use at most 500 characters.'),
  visibility: z.enum(['public', 'private']),
  /**
   * `""` in the field, `null` on the wire — never `string | null` in the
   * field itself. `Field`'s children get their `field.value` from one
   * generic type shared by every `<Field>` on this form, inferred from the
   * *whole* schema rather than narrowed per field; a `folderId` typed
   * `string | null` here would widen `name` and `alt`'s `field.value` the
   * same way and break `<Input>` and `<Textarea>`, which take a `string` and
   * nothing else. `""` can never collide with a real folder id — the API
   * mints those as 24 lower-case hex characters — so the sentinel and the
   * domain never meet, and the transform is where `""` becomes the `null`
   * that a patch's root actually means.
   */
  folderId: z.string().transform((value) => (value === '' ? null : value)),
})

/**
 * The three things about a file that can change (spec §8, §9.3): what it is
 * called, what it shows, and which folder it sits in. Everything else on the
 * sheet is read-only, because the bytes are immutable and so is what
 * describes them.
 *
 * The name the API *stored* is what comes back into the field, never the one
 * that was typed: §3.1 normalises a name on the way in — NFC, no path, one
 * space between words — and a field still showing `Site  logo` after the
 * server saved `Site logo` is a screen disagreeing with what delivery serves.
 * So the save resets the form from the response rather than from the values
 * it sent, which is also what puts `Save` back out of reach. `folderId`
 * follows the same rule for the same reason, though nothing normalises it:
 * the response is still the one true state of the record, and resetting from
 * anything else is a form trusting its own guess over the server's answer.
 *
 * An empty alt is sent as `null` — "decorative", which the help text says —
 * and never as `""`, which the API would store as an alt of nothing.
 *
 * `folderId` is always sent, never omitted: a patch's `folderId: null` moves a
 * file back to the root and is a different instruction from leaving the field
 * out of the body entirely, so "No folder" chosen from the select has to
 * arrive as the explicit `null` that means it, not as a field this request
 * happens not to mention.
 */
export function AssetDetailsForm({ slug, asset }: { slug: string; asset: AssetView }) {
  const update = useUpdateAsset(slug)
  const folders = useFolders(slug)
  const allFolders = folders.data?.items ?? []
  // The visibility this save is waiting to be confirmed for, and `null` when
  // nothing is waiting. Holding the *target* rather than the form values keeps
  // the form the one place the values live: the confirmed save re-submits it,
  // so a 422 still lands under the input it is about.
  const [confirming, setConfirming] = useState<AssetVisibility | null>(null)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      name: asset.name,
      alt: asset.alt ?? '',
      visibility: asset.visibility,
      folderId: asset.folderId ?? '',
    },
    mutate: (values) =>
      update.mutateAsync({
        id: asset.id,
        body: {
          name: values.name,
          alt: values.alt.trim() === '' ? null : values.alt,
          visibility: values.visibility,
          folderId: values.folderId,
        },
      }),
    onSuccess: (saved) => {
      form.reset({
        name: saved.name,
        alt: saved.alt ?? '',
        visibility: saved.visibility,
        folderId: saved.folderId ?? '',
      })
    },
  })

  /**
   * A visibility change is asked about before it is made; everything else
   * saves as it always did.
   *
   * Validated first: a confirmation over a form the API is about to refuse
   * asks a question whose answer changes nothing, so an invalid form goes
   * straight to the submit that puts the messages under the inputs.
   */
  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const next = form.getValues('visibility')
    if (next === asset.visibility || !(await form.trigger())) {
      await submit()
      return
    }
    setConfirming(next)
  }

  return (
    <ApiForm form={form} onSubmit={handleSubmit} banner={banner}>
      <p className="text-xs text-muted-foreground">{SHARED_HELP}</p>
      <Field control={form.control} name="name" label="Name">
        {(field) => <Input {...field} aria-required="true" />}
      </Field>
      <Field control={form.control} name="alt" label="Description" help={altHelp(asset.mime)}>
        {(field) => <Textarea {...field} rows={3} />}
      </Field>
      {/* Only once the project has a folder, the same condition the Media
          page and the picker already keep (spec §8): until somebody makes
          one there is a single place for a file to be, and a select whose
          only option is "No folder" is a control that cannot change
          anything — a third place to break the promise that the library
          looks exactly as it did before folders existed.

          Not `Field`: it always renders a `<FieldLabel>`, and `FolderSelect`
          and `VisibilityToggle` already render their own `<label>` — two
          labels for one control is worse than none. `Controller` gives the
          same value/onChange without one, the way `NewKeyForm`'s
          self-labelling `kind` radios already do. */}
      {allFolders.length > 0 ? (
        <Controller
          control={form.control}
          name="folderId"
          render={({ field }) => (
            <FolderSelect
              id={field.name}
              folders={allFolders}
              // `FolderSelect`'s own contract is `null` for the root, which
              // reads honestly wherever it is reused; the field's `""`
              // sentinel is this form's own affair and stops at this boundary.
              value={field.value === '' ? null : field.value}
              onChange={(next) => field.onChange(next ?? '')}
            />
          )}
        />
      ) : null}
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
      {/* Mounted only while it is being asked, so the usage query it runs is
          made when somebody is waiting for the answer and not on every sheet
          that is merely open. Cancelling unmounts it and leaves the form
          exactly as it was — still dirty, still showing the new choice. */}
      {confirming ? (
        <VisibilityConfirm
          slug={slug}
          asset={asset}
          to={confirming}
          open
          onOpenChange={(open) => {
            if (!open) setConfirming(null)
          }}
          onConfirm={submit}
        />
      ) : null}
    </ApiForm>
  )
}
