import { useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Controller, useWatch } from 'react-hook-form'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { ApiError, pathLedMessage } from '@/api/errors'
import { usePutDocument, type DocumentType } from '@/api/hooks/documents'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  folderOf,
  isValidKey,
  KEY_MESSAGE,
  KEY_TAKEN_MESSAGE,
  KEYS_UNCHECKED_MESSAGE,
} from '@/lib/key'
import { singletonRefusal } from '@/lib/components'
import { documentPath, type DocumentSearch } from '@/lib/tree'
import { TakenKeysNotice } from './taken-keys-notice'
import { useDocumentSeed } from './use-document-seed'
import { useTakenKeys } from './use-taken-keys'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The three kinds of document, named the way a person would ask for them. */
/** The status and the sentence a refusal this dialog makes itself carries. */
const UNPROCESSABLE = 422
const COULD_NOT_CREATE = 'Could not create the document.'

const TYPES: { value: DocumentType; label: string }[] = [
  { value: 'json', label: 'Structured' },
  { value: 'md', label: 'Markdown' },
  { value: 'text', label: 'Plain text' },
]

interface NewDocumentDialogProps {
  project: ProjectView
  /** The environment the document is created in. */
  env: string
  /** The `?env=` the URL carries, so the editor opens in the same place. */
  urlEnv: string | undefined
  /** The folder being looked at; the key starts here. */
  prefix: string
  /** The folder's `_index` type, where it has one. */
  defaultType: DocumentType | null
}

/**
 * Creating a document, which is a key and a shape and nothing else.
 *
 * The body is not asked for, because the point of this dialog is to get to the
 * editor, and asking somebody to write content in a modal that has none of the
 * editor's tools would be asking them to do the work twice. A Markdown or text
 * document starts empty. A structured one starts with the least its folder's
 * schema accepts (`useDocumentSeed`): the API measures every write against the
 * schema in force, so a folder bound to a schema with a required field would
 * refuse `{}` — and the way round that was to create the page before binding
 * the folder, which nobody should have to know.
 *
 * The content is unmounted with the dialog, so every opening starts from the
 * folder's current defaults rather than from whatever was typed and abandoned
 * last time.
 */
export function NewDocumentDialog({
  project,
  env,
  urlEnv,
  prefix,
  defaultType,
}: NewDocumentDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          New document
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New document</DialogTitle>
          <DialogDescription>
            The key is the document's address: it is what the CLI checks out and what delivery
            serves.
          </DialogDescription>
        </DialogHeader>
        <NewDocumentForm
          project={project}
          env={env}
          urlEnv={urlEnv}
          prefix={prefix}
          defaultType={defaultType}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function NewDocumentForm({
  project,
  env,
  urlEnv,
  prefix,
  defaultType,
  onDone,
}: NewDocumentDialogProps & { onDone: () => void }) {
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)
  // Every key in the environment, in every locale — not just this folder's.
  // A key is only free if nothing anywhere is using it, and the listing the
  // tree already drains at the root is the same query, so this is a cache hit
  // whenever the person got here from the top level.
  const keys = useTakenKeys(project.slug, env)

  const schema = useMemo(
    () =>
      z.object({
        key: z
          .string()
          .refine(isValidKey, KEY_MESSAGE)
          // Before the request, not after it: the API would answer this `PUT`
          // with a `200` and a document that used to have content in it.
          //
          // `keys.ready` first, because an unread listing and an empty one are
          // the same empty set — a guard that passes when it checked nothing is
          // not a guard. Submit is disabled until the listing lands.
          .refine(
            (key) => keys.ready && !keys.taken.has(key),
            keys.ready ? KEY_TAKEN_MESSAGE : KEYS_UNCHECKED_MESSAGE,
          ),
        type: z.enum(['json', 'md', 'text']),
        locale: z.string().min(1, 'Choose a locale.'),
      }),
    [keys.ready, keys.taken],
  )
  // Where to go once the API has agreed the document exists. Held rather than
  // recomputed, because `onSuccess` is not handed the values that were sent.
  const created = useRef<{ to: string; search: DocumentSearch } | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      // Pre-filled with the folder in view: a new document almost always
      // belongs where the person is already standing.
      key: prefix,
      type: defaultType ?? 'json',
      locale: project.defaultLocale,
    },
    // What the API had to say about the body, led by the path it is about: the
    // dialog has no field for the body, so the message would otherwise be an
    // orphan in the banner with nothing saying where to look.
    fields: (fields) =>
      Object.fromEntries(
        Object.entries(fields).map(([path, message]) => [
          path,
          path === 'content' || path.startsWith('content.')
            ? pathLedMessage(path, message)
            : message,
        ]),
      ),
    mutate: async ({ key, type, locale }) => {
      // Before the request: the folder in force binds a singleton, so no key
      // inside it is one the API will take, and its own sentence names the key
      // that would work.
      if (seed.singleton !== null) {
        throw new ApiError(UNPROCESSABLE, 'validation_failed', COULD_NOT_CREATE, {
          key: singletonRefusal(seed.singleton),
        })
      }
      await put.mutateAsync({
        key,
        locale,
        body: { type, content: type === 'json' ? seed.content : '' },
      })
      // `prefix` is the document's own folder, the same answer the tree row
      // would have given: arriving in the editor should leave the sidebar where
      // the new document is, not at the root.
      created.current = {
        to: documentPath(project.slug, key),
        search: { env: urlEnv, locale, prefix: folderOf(key) },
      }
    },
    onSuccess: () => {
      onDone()
      if (created.current) void navigate(created.current)
    },
  })

  // The body the folder in force asks for, kept up with the key as it is
  // typed: `docs/a` and `docs/guides/a` may answer to different schemas.
  const seed = useDocumentSeed({
    slug: project.slug,
    env,
    locale: project.defaultLocale,
    key: useWatch({ control: form.control, name: 'key' }),
    enabled: useWatch({ control: form.control, name: 'type' }) === 'json',
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <TakenKeysNotice keys={keys} />
      <Field
        control={form.control}
        name="key"
        label="Key"
        help="Lowercase, slash-separated — docs/getting-started."
      >
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>

      <Controller
        control={form.control}
        name="type"
        render={({ field }) => (
          <FieldSet>
            <FieldLegend variant="label">Type</FieldLegend>
            <div className="flex flex-wrap gap-4">
              {TYPES.map((type) => (
                <label key={type.value} className="flex items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name={field.name}
                    value={type.value}
                    checked={field.value === type.value}
                    onChange={() => field.onChange(type.value)}
                    onBlur={field.onBlur}
                  />
                  {type.label}
                </label>
              ))}
            </div>
          </FieldSet>
        )}
      />

      <Field control={form.control} name="locale" label="Locale">
        {(field) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id={field.id} aria-describedby={field['aria-describedby']}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {project.locales.map((locale) => (
                <SelectItem key={locale} value={locale}>
                  {locale}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending || !keys.ready || !seed.ready}>
          Create document
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
