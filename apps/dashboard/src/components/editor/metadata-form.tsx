import { useEffect, useRef, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { z } from 'zod'
import { schemasQuery } from '@/api/hooks/schemas'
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
import { Field as FieldRoot, FieldDescription, FieldTitle } from '@/components/ui/field'
import { Textarea } from '@/components/ui/textarea'
import { componentLabel } from '@/lib/components'
import { isIndexKey, isSchemaKey, isSingletonKey } from '@/lib/key'
import { leafName } from '@/lib/tree'
import { SideCard } from './side-card'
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
  /**
   * Which schema validates this document's content.
   *
   * Three answers rather than two: a name binds the document, `null` hands the
   * question back to the folder, and `undefined` is the document that cannot
   * have one at all — Markdown, plain text, and a folder's own settings — where
   * the `PUT` says nothing about the field rather than saying "none".
   */
  schema: string | null | undefined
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
 * The Schema select's value for "no schema of this document's own".
 *
 * Capitalised so it cannot collide with a schema: a name is a key segment and
 * key segments are lowercase (`src/lib/key.ts`), so no schema can ever be
 * called this. An empty string is not an option — Radix reserves it for the
 * placeholder and refuses an item that carries it.
 */
const INHERIT = 'Inherit'

/** What a Schema select says under it, whichever way it is answered. */
const SCHEMA_HELP = "Validates this document's content. Inherit from the folder, or pick one here."

/**
 * What a singleton's instance says where the Schema select would be (§6.6).
 *
 * There is nothing to choose: the key *is* the binding, and the API refuses a
 * `schema` on it — "A singleton is bound to its component." — so a select here
 * would be a control whose every answer is a 422. The component is named the
 * way every other screen names one (`componentLabel`), because "the settings
 * component" and "the Settings component" would be two things to the reader.
 */
function singletonNote(label: string): string {
  return `This is the one instance of the ${label} component.`
}

/**
 * Whether a document is one a schema can describe.
 *
 * Only a json body has fields to check, and the two reserved keys are rules
 * rather than content: `_index` *names* the schema its neighbours inherit, and
 * a `_schemas/<name>` body *is* a schema. Binding either to a schema would
 * validate the wrong document, and the API says so — it reports no effective
 * schema for a reserved key and ignores a binding written to one — so the field
 * is absent rather than present and ineffective.
 */
function bindsSchema(document: DocumentView): boolean {
  return (
    document.type === 'json' &&
    !isIndexKey(document.key) &&
    !isSchemaKey(document.key) &&
    // A singleton's instance is bound by its key rather than by a field, and
    // the API refuses a `schema` on it whether or not the component still
    // carries the flag (§8.6) — so the key is what this asks, not the row's
    // `schemaSource`, which is the same answer arrived at from further away.
    !isSingletonKey(document.key)
  )
}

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
  // Optional because the field is only *rendered* for a document that can have
  // a schema; `undefined` in and `undefined` out is how a Markdown document
  // sends no opinion rather than sending "none".
  schema: z
    .string()
    .optional()
    .transform((name) => (name === undefined ? undefined : name === INHERIT ? null : name)),
  message: z
    .string()
    .max(500, 'Keep the note under 500 characters.')
    .transform((note) => (note.trim() === '' ? undefined : note)),
})

type MetadataIn = z.input<typeof schema>

interface MetadataFormProps {
  /** Whose schemas the Schema select is a list of. */
  slug: string
  env: string
  /**
   * The project's default locale — the row every binding is read from.
   *
   * Named rather than described, because the Schema select has to say *where* an
   * inherited binding came from and "the default locale" is not somewhere a
   * translator can go. `en-US` is.
   */
  defaultLocale: string
  document: DocumentView
  /**
   * The form's DOM id. The Save button is in the page bar and nowhere else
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
  /**
   * Whether these fields are somebody else's business for the moment.
   *
   * The conflict recovery is the one case: while it is open, the metadata of
   * the save it refused is one of the two sides being reconciled *in the
   * panel*, and a title typed out here would be neither shown there nor sent
   * with the resolved save — and then quietly replaced when the document is
   * re-read. Unavailable is the honest state; the caller says why beside it.
   */
  disabled?: boolean
  /** Whether anything here differs from the document — part of "unsaved". */
  onDirtyChange?: (dirty: boolean) => void
  /**
   * The page-level message of a failed save, or `null` once there is none.
   *
   * Reported rather than drawn: this form lives in a 320px aside, which is
   * not where a person looks for "the save was refused". The editor owns a
   * banner slot above the whole grid and puts it there. Field messages are
   * not part of this — a 422 about the title stays under the Title input,
   * which is where §9.3 puts it — only what no field could hold moves.
   */
  onBanner?: (message: string | null) => void
  /**
   * A sentence at the top of the Details card, for the caller to say why the
   * fields are unavailable when `disabled` — this form has no idea why.
   */
  notice?: ReactNode
}

/**
 * Everything about a document that is not the document (spec §9.2).
 *
 * A form of its own, with its own validation, but not its own Save: metadata
 * and content are one document and one `PUT`, so there is one button for both
 * and it is in the page bar.
 *
 * One form drawn as three cards of the details column (dashboard redesign
 * §5.3): Details (what the document is called and where it sorts), Publishing
 * (what delivery does with it) and Change note (what this save says about
 * itself). One `<form>` around all three rather than three forms, because
 * they go up in one save: the note is a field of the same submit as the title,
 * which is why it sits in its own card at the bottom rather than in a popover
 * Save would have to open first. When only these fields changed, the write carries
 * the content back unaltered and the API appends no version for it — editing a
 * title does not invent a revision of the text.
 */
export function MetadataForm({
  slug,
  env,
  defaultLocale,
  document,
  formId,
  onSave,
  disabled = false,
  onDirtyChange,
  onBanner,
  notice,
}: MetadataFormProps) {
  const inherits = document.searchableSource === 'folder'
  const binds = bindsSchema(document)
  // The other document with no select: one that has a component and no say in
  // it. `effectiveSchema` is that component — the API answers the name off the
  // key — and the key's own last segment is the same name, for the row that
  // arrived without one.
  const singleton = isSingletonKey(document.key)
  const bound = singleton ? (document.effectiveSchema ?? leafName(document.key)) : null

  // Every schema this environment holds, for the select to list — and only
  // where there is a select, because a Markdown document or a reserved key
  // would spend the request on a list it never shows.
  //
  // Never awaited and never a state of its own: while it is loading, and after
  // it has failed, the select still opens on the answers that need no listing —
  // inherit, and whatever this document is already bound to. A document that
  // *has* a schema must never be drawn as one that has none because a listing
  // was slow or a request went wrong.
  // For the singleton too, which shows no select and still has to name the
  // component: its title is what the library, the pickers and every dialog
  // call it, and that lives on the same listing.
  const schemas = useQuery({ ...schemasQuery(slug, env), enabled: binds || singleton })
  const names = schemas.data?.items.map((item) => item.name) ?? []
  // Sorted only where the fallback is used: the API answers in name order, and
  // a name it did not list would otherwise jump the fence to the end.
  const listed =
    document.schema !== null && !names.includes(document.schema)
      ? [...names, document.schema].sort()
      : names
  /**
   * What each option says, which is the component's title (§8.3).
   *
   * This select binds a document to a component, and it was the one control in
   * the dashboard still naming one by its key: the library, every picker and
   * every dialog say "Hero" while this said `hero`. The name stays in the
   * value, because the value *is* the name the API stores. A name the listing
   * does not carry — the document's own binding to a component that has since
   * gone — keeps the name as its label, which is all anything knows about it.
   */
  const titles = new Map(schemas.data?.items.map((item) => [item.name, componentLabel(item)]))
  const options = listed.map((name) => ({ name, label: titles.get(name) ?? name }))
  const titleOf = (name: string | null) => (name === null ? '' : (titles.get(name) ?? name))

  // What the singleton's sentence calls its component, or `null` while it has
  // no business saying: the title arrives with the listing, so a sentence said
  // before that lands would name the component `settings` and then rename it
  // `Settings` under whoever was reading it. A row that is not a singleton has
  // no sentence at all.
  const named =
    bound === null || schemas.isPending
      ? null
      : componentLabel(
          schemas.data?.items.find((item) => item.name === bound) ?? { name: bound, title: null },
        )

  const values: MetadataIn = {
    title: document.title ?? '',
    order: String(document.order),
    tags: document.tags.join(', '),
    searchable: inherits ? 'inherit' : document.searchable ? 'on' : 'off',
    schema: binds ? (document.schema ?? INHERIT) : undefined,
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

  // Up to the editor's banner slot rather than into this form's own, for the
  // reason on the prop. `null` goes up too: the hook clears the banner as the
  // next attempt starts, and the slot has to follow it.
  useEffect(() => {
    onBanner?.(banner)
  }, [banner, onBanner])

  return (
    <ApiForm form={form} onSubmit={submit} banner={null} id={formId}>
      {/* `disabled` rather than `aria-disabled`, the opposite of the Save
          button's trade: there is nothing here to come back to and nothing to
          announce on arrival — the point is that these values cannot be typed
          and then lost. A fieldset carries it to every control at once,
          including the selects, which are buttons. */}
      <fieldset
        disabled={disabled}
        aria-disabled={disabled || undefined}
        // A fieldset is `min-width: min-content` by default, which would let a
        // long select label push the column wider than its 320 px.
        className="flex min-w-0 flex-col gap-4"
      >
        <SideCard title="Details">
          {notice}
          <Field control={form.control} name="title" label="Title">
            {(field) => <Input {...field} value={String(field.value ?? '')} />}
          </Field>
          {/* Side by side: two short answers, and the column is long enough.
              Help under the boxes on this redesigned screen, so the two boxes
              line up however long either sentence is. */}
          <div className="grid grid-cols-2 gap-3">
            <Field
              control={form.control}
              name="order"
              label="Order"
              help="Lower comes first, within its folder."
              helpPlacement="below"
            >
              {(field) => (
                <Input inputMode="numeric" {...field} value={String(field.value ?? '')} />
              )}
            </Field>
            <Field
              control={form.control}
              name="tags"
              label="Tags"
              help="Comma-separated — marketing, landing-page."
              helpPlacement="below"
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
          </div>
        </SideCard>

        <SideCard title="Publishing">
          <Field
            control={form.control}
            name="searchable"
            label="Searchable"
            help="Whether delivery's search may return this document."
            helpPlacement="below"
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

          {binds ? (
            <Field
              control={form.control}
              name="schema"
              label="Schema"
              help={SCHEMA_HELP}
              helpPlacement="below"
            >
              {(field) => (
                <Select value={String(field.value ?? INHERIT)} onValueChange={field.onChange}>
                  {/* Marked as well as described: the API refuses an unknown schema
                    name with `schema`, so this is the one select on the form that
                    can receive a field error — and a message under a control that
                    still looks untouched is a message beside the problem. */}
                  <SelectTrigger
                    id={field.id}
                    aria-describedby={field['aria-describedby']}
                    aria-invalid={field['aria-invalid']}
                    data-invalid={field['data-invalid']}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {/* Four labels, because there are four things this option can
                      mean. Inheriting from a folder: the schema it is getting,
                      named — the API says which one is in force, though not which
                      ancestor supplied it, so the folder itself is not named.
                      Inheriting from the key: a schema binds a key rather than one
                      locale, so a translation with no binding of its own is bound
                      by the default locale's row — and the locale is named,
                      because that is a row a translator can actually open, where
                      "the folder" is not. Until this label existed such a
                      translation read `None` while it was in fact bound, which is
                      the one answer that is not merely vague but false. Bound to
                      its own: what choosing this *does*, since the document's own
                      answer is the only one the API reports and what is left is
                      unknown until the binding is gone. Neither: plain absence,
                      with no folder promised that may not exist. */}
                    <SelectItem value={INHERIT}>
                      {document.schemaSource === 'folder'
                        ? `Inherited from folder: ${titleOf(document.effectiveSchema)}`
                        : document.schemaSource === 'key'
                          ? `Inherited from ${defaultLocale}: ${titleOf(document.effectiveSchema)}`
                          : document.schemaSource === 'document'
                            ? 'Inherit from folder'
                            : 'None'}
                    </SelectItem>
                    {options.map((option) => (
                      <SelectItem key={option.name} value={option.name}>
                        {option.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </Field>
          ) : named === null ? null : (
            // A title rather than a label, because there is no control for a label
            // to be `for` — and the row still reads as one of the fields beside it,
            // which is where somebody looks for the answer to "what validates this".
            <FieldRoot>
              <FieldTitle>Schema</FieldTitle>
              <FieldDescription>{singletonNote(named)}</FieldDescription>
            </FieldRoot>
          )}
        </SideCard>

        <SideCard title="Change note">
          <Field
            control={form.control}
            name="message"
            label="Message"
            help="Describe this change (optional)"
            helpPlacement="below"
          >
            {(field) => <Textarea rows={2} {...field} value={String(field.value ?? '')} />}
          </Field>
        </SideCard>
      </fieldset>
    </ApiForm>
  )
}
