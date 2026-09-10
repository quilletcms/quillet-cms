import { useEffect, useRef } from 'react'
import { z } from 'zod'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Textarea } from '@/components/ui/textarea'
import type { components } from '@/api/schema'

type DocumentView = components['schemas']['DocumentView']

/** A tag, as delivery indexes it: a lowercase slug (spec §5.4). */
const TAG = /^[a-z0-9][a-z0-9-]*$/

const TAG_MESSAGE =
  'Tags are lowercase letters, numbers and dashes — marketing, landing-page — and start with a letter or number.'

/** What the API is sent, once the fields have been parsed. */
export interface DocumentMetadata {
  title: string | null
  order: number
  tags: string[]
  /** `null` means "whatever the folder says"; the API resolves it per request. */
  searchable: boolean | null
  /** Undefined rather than an empty string: no note is not a note that is blank. */
  message: string | undefined
}

/** What to say under an Order box holding something that is not a whole number. */
const ORDER_MESSAGE = 'Use a whole number.'

/**
 * The three-way answer to "should this be searchable", as a select can hold it.
 * `inherit` is not a value the API stores — it is the *absence* of one.
 */
const SEARCHABLE = ['inherit', 'on', 'off'] as const

/**
 * Fields in, metadata out.
 *
 * Every input holds a string, because that is what an input holds; the schema
 * is where each one becomes what the API wants. Doing it here rather than in
 * the submit handler is what lets a bad tag be a message under the Tags field
 * instead of a 422 that arrives after a round trip.
 */
const schema = z.object({
  title: z
    .string()
    .max(200, 'Keep the title under 200 characters.')
    // An empty box means the document has no title of its own, which the API
    // spells `null`. `''` would be a title made of nothing.
    .transform((title) => (title.trim() === '' ? null : title)),
  // Piped through a non-empty string rather than coerced straight from the
  // field: `Number('')` is `0`, so an emptied box would quietly claim the
  // document comes first in its folder. An empty answer is no answer.
  order: z
    .string()
    .trim()
    .min(1, ORDER_MESSAGE)
    .transform(Number)
    .refine(Number.isInteger, ORDER_MESSAGE),
  tags: z
    .string()
    .transform((value) =>
      value
        .split(',')
        .map((tag) => tag.trim().toLowerCase())
        .filter((tag) => tag !== ''),
    )
    .refine((tags) => tags.length <= 32, 'Use at most 32 tags.')
    .refine((tags) => tags.every((tag) => TAG.test(tag)), TAG_MESSAGE),
  searchable: z
    .enum(SEARCHABLE)
    .transform((choice) => (choice === 'inherit' ? null : choice === 'on')),
  message: z
    .string()
    .max(500, 'Keep the note under 500 characters.')
    .transform((note) => (note.trim() === '' ? undefined : note)),
})

type MetadataIn = z.input<typeof schema>

interface MetadataFormProps {
  document: DocumentView
  /**
   * The form's DOM id. The Save button is in the top bar and nowhere else
   * (spec §9.2), so it reaches this form through `form={formId}` rather than by
   * being inside it.
   */
  formId: string
  /**
   * Saves, and says whether it landed.
   *
   * `false` is not a form error and must not be reported as one: a document
   * that moved on under the edit means nothing here is wrong, so the fields
   * keep both their values and their unsaved state while the screen says what
   * happened somewhere the person can act on it.
   */
  onSave: (metadata: DocumentMetadata) => Promise<boolean>
  /** Whether anything here differs from the document — part of "unsaved". */
  onDirtyChange?: (dirty: boolean) => void
}

/**
 * Everything about a document that is not the document (spec §9.2).
 *
 * A form of its own, with its own validation, but not its own Save: metadata
 * and content are one document and one `PUT`, so there is one button for both
 * and it is in the top bar. When only these fields changed, the write carries
 * the content back unaltered and the API appends no version for it — editing a
 * title does not invent a revision of the text.
 */
export function MetadataForm({ document, formId, onSave, onDirtyChange }: MetadataFormProps) {
  const inherits = document.searchableSource === 'folder'

  const values: MetadataIn = {
    title: document.title ?? '',
    order: String(document.order),
    tags: document.tags.join(', '),
    searchable: inherits ? 'inherit' : document.searchable ? 'on' : 'off',
    // Always empty: a note describes one change, so the next change starts
    // without the last one's words still in the box.
    message: '',
  }

  // Whether the save the form is waiting on actually landed. A ref rather than
  // state because nothing renders differently for it — it only decides whether
  // the fields are now the document or still an unsaved edit of it.
  const landed = useRef(false)

  const { form, submit, banner } = useApiForm<MetadataIn, DocumentMetadata>({
    schema,
    defaultValues: values,
    mutate: async (metadata) => {
      landed.current = await onSave(metadata)
    },
    onSuccess: () => {
      // What was just sent *is* the document now, so the form is clean without
      // waiting for the read that confirms it. The note goes, because it
      // described the change that has now been made.
      if (landed.current) form.reset({ ...form.getValues(), message: '' })
    },
  })

  // And the other direction: when the document itself changes underneath the
  // form — a reload after a conflict, most of all — the fields follow it. Keyed
  // on the values rather than on the object, so a refetch that changed nothing
  // cannot throw away what somebody is in the middle of typing.
  const { reset } = form
  const signature = JSON.stringify(values)
  useEffect(() => {
    reset(JSON.parse(signature) as MetadataIn)
  }, [signature, reset])

  const dirty = form.formState.isDirty
  useEffect(() => {
    onDirtyChange?.(dirty)
  }, [dirty, onDirtyChange])

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner} id={formId}>
      <Field control={form.control} name="title" label="Title">
        {(field) => <Input {...field} value={String(field.value ?? '')} />}
      </Field>

      <Field
        control={form.control}
        name="order"
        label="Order"
        help="Lower comes first, within its folder."
      >
        {(field) => <Input inputMode="numeric" {...field} value={String(field.value ?? '')} />}
      </Field>

      <Field
        control={form.control}
        name="tags"
        label="Tags"
        help="Comma-separated — marketing, landing-page."
      >
        {(field) => (
          <Input
            autoComplete="off"
            spellCheck={false}
            {...field}
            value={String(field.value ?? '')}
          />
        )}
      </Field>

      <Field
        control={form.control}
        name="searchable"
        label="Searchable"
        help="Whether delivery’s search may return this document."
      >
        {(field) => (
          // `Field` hands the render prop a value typed as any of the
          // form's fields, so it arrives widened; the schema is what keeps it
          // one of the three.
          <Select value={String(field.value ?? '')} onValueChange={field.onChange}>
            <SelectTrigger id={field.id} aria-describedby={field['aria-describedby']}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {/* The folder's answer is named in the label, because "inherit"
                  on its own tells nobody what they are about to get. */}
              <SelectItem value="inherit">
                {inherits
                  ? `Inherit (currently ${document.searchable ? 'on' : 'off'} from folder)`
                  : 'Inherit'}
              </SelectItem>
              <SelectItem value="on">On</SelectItem>
              <SelectItem value="off">Off</SelectItem>
            </SelectContent>
          </Select>
        )}
      </Field>

      <Field
        control={form.control}
        name="message"
        label="Message"
        help="Describe this change (optional)"
      >
        {(field) => <Textarea rows={2} {...field} value={String(field.value ?? '')} />}
      </Field>
    </ApiForm>
  )
}
