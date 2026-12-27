import { useMemo, useRef } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { useWatch } from 'react-hook-form'
import { z } from 'zod'
import { useAllDocuments, useFolderMetas, usePutDocument } from '@/api/hooks/documents'
import { ancestorsOf } from '@/components/docs/use-document-seed'
import { useTakenKeys } from '@/components/docs/use-taken-keys'
import { useDocumentSchema } from '@/components/editor/use-document-schema'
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
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { bindingFor, componentLabel, slugify } from '@/lib/components'
import {
  folderOf,
  isValidKey,
  KEY_MESSAGE,
  KEY_TAKEN_MESSAGE,
  KEYS_UNCHECKED_MESSAGE,
} from '@/lib/key'
import { seedFor } from '@/lib/schema-seed'
import { documentPath, isReservedFolder } from '@/lib/tree'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type SchemaSummary = components['schemas']['SchemaSummary']

/** What the root is called in a list of folders, since it has no name. */
const ROOT_LABEL = 'The root'

/** The value a `Select` carries for the root, which may not be `''`. */
const ROOT_VALUE = '/'

interface NewInstanceDialogProps {
  project: ProjectView
  /** The environment the instance is created in. */
  env: string
  /** The `?env=` the URL carries, so the editor opens in the same place. */
  urlEnv: string | undefined
  item: SchemaSummary
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * A document made from a component (§6.2).
 *
 * Three questions and one decision. The questions are where it goes, what it is
 * called and what to call it on screen; the decision is whether to write the
 * binding down or let the folder carry it.
 *
 * The body is seeded rather than left empty, for the reason the New document
 * dialog seeds one: the API measures every write against the component in
 * force, so a component with a required field would refuse `{}` — and the way
 * round that was to create the page before binding it, which nobody should have
 * to know.
 */
export function NewInstanceDialog({
  project,
  env,
  urlEnv,
  item,
  open,
  onOpenChange,
}: NewInstanceDialogProps) {
  const label = componentLabel(item)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New instance of {label}</DialogTitle>
          <DialogDescription>
            A document with {label}&apos;s fields, which the editor opens as a form. The key is its
            address: it is what the CLI checks out and what delivery serves.
          </DialogDescription>
        </DialogHeader>
        {/* Unmounted with the dialog, so every opening starts from the
            component's own name rather than from an abandoned draft. */}
        {open ? (
          <NewInstanceForm
            project={project}
            env={env}
            urlEnv={urlEnv}
            item={item}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

export function NewInstanceForm({
  project,
  env,
  urlEnv,
  item,
  onDone,
}: Omit<NewInstanceDialogProps, 'open' | 'onOpenChange'> & { onDone: () => void }) {
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)
  const keys = useTakenKeys(project.slug, env)
  const folders = useFolderChoices(project.slug, env)

  // The whole key rather than the box: the grammar is about the address, and
  // the folder is half of it. `keys.ready` first, because an unread listing and
  // an empty one are the same empty set — a guard that passes when it checked
  // nothing is not a guard.
  const schema = useMemo(
    () =>
      z
        .object({ folder: z.string(), key: z.string(), title: z.string() })
        .superRefine(({ folder, key }, ctx) => {
          const full = `${folder === ROOT_VALUE ? '' : folder}${key}`
          const message = !isValidKey(full)
            ? KEY_MESSAGE
            : !keys.ready
              ? KEYS_UNCHECKED_MESSAGE
              : keys.taken.has(full)
                ? KEY_TAKEN_MESSAGE
                : null
          if (message !== null) ctx.addIssue({ code: 'custom', path: ['key'], message })
        }),
    [keys.ready, keys.taken],
  )

  // Where to go once the API has agreed the document exists. Held rather than
  // recomputed, because `onSuccess` is not handed the values that were sent.
  const created = useRef<string | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { folder: ROOT_VALUE, key: slugify(componentLabel(item)), title: '' },
    mutate: async ({ folder, key, title }) => {
      const full = `${folder === ROOT_VALUE ? '' : folder}${key}`
      await put.mutateAsync({
        // In the project's default locale: a translation is written from the
        // editor, against a body that already exists.
        key: full,
        locale: project.defaultLocale,
        body: {
          type: 'json',
          content: seed,
          title: title === '' ? null : title,
          schema: binding,
          message: 'Created',
        },
      })
      created.current = full
    },
    onSuccess: () => {
      onDone()
      if (created.current !== null) {
        void navigate({
          to: documentPath(project.slug, created.current),
          search: {
            env: urlEnv,
            locale: project.defaultLocale,
            prefix: folderOf(created.current),
          },
        })
      }
    },
  })

  const folder = useWatch({ control: form.control, name: 'folder' })
  const key = useWatch({ control: form.control, name: 'key' })
  const prefix = folder === ROOT_VALUE ? '' : folder
  const full = `${prefix}${key}`

  // What the folder would hand this document anyway, so the binding is written
  // down only where it says something the folder does not.
  //
  // Read off the *whole key* rather than off the select, because the Key box
  // takes a path: the API's document listing leaves an `_index` out, so a
  // folder that holds nothing but its own settings row — the folder somebody
  // just made to put the first instance in — is in no derived list of folders
  // anywhere in this dashboard, and typing the path is how it is reached. A
  // folder default read off the select would then be the root's, and the
  // binding would be written down where the folder already says it.
  const folderDefault = useFolderDefault(project.slug, env, project.defaultLocale, folderOf(full))
  const binding = bindingFor(item.name, folderDefault)

  // The component's own draft and everything it reaches, so a required
  // embedded component is seeded recursively.
  const { schemas } = useDocumentSchema({
    slug: project.slug,
    env,
    locale: project.defaultLocale,
    name: item.name,
    enabled: true,
  })
  const body = schemas[item.name]
  const seed = body === undefined ? {} : seedFor(body, schemas, project.defaultLocale)

  // Said where the person can see it, because the key they are typing is only
  // half of the address.
  const keyHelp =
    full === prefix
      ? 'The last part of the key, or a path of its own; the folder is the rest of it.'
      : `The document will be ${full}.`

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field control={form.control} name="folder" label="Folder">
        {(field) => (
          <Select value={field.value} onValueChange={field.onChange}>
            <SelectTrigger id={field.id} aria-describedby={field['aria-describedby']}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {folders.map((choice) => (
                <SelectItem key={choice} value={choice}>
                  {choice === ROOT_VALUE ? ROOT_LABEL : choice}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </Field>

      <Field control={form.control} name="key" label="Key" help={keyHelp}>
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>

      <Field
        control={form.control}
        name="title"
        label="Title"
        help="Optional — what this document is called in the tree."
      >
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        {/* Held until the body is known: an instance created before the
            component arrived would be created empty and refused, which is the
            thing the seed exists to stop. */}
        <Button type="submit" disabled={pending || body === undefined}>
          Create instance
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}

/**
 * Every folder an instance may go into, the root first.
 *
 * Derived from the environment's keys rather than asked for: a folder is not a
 * thing the API holds, it is what the keys under it make. The three reserved
 * ones are left out — `_schemas/` holds components rather than content,
 * `_singletons/` holds exactly the instances this dialog is not for (§6.6),
 * and `_lakes/` holds data lakes, which are structure (data lakes spec §5.3).
 */
function useFolderChoices(slug: string, env: string): string[] {
  const { items } = useAllDocuments(slug, env, '', { staleTime: 30_000 })
  return useMemo(() => {
    const folders = new Set<string>()
    for (const item of items) {
      const folder = folderOf(item.key)
      if (folder === '') continue
      // The one predicate the tree's ordering reads too, so the folders the
      // system owns are the same set on both screens.
      if (isReservedFolder(folder)) continue
      // Every ancestor too: a folder with nothing directly in it is still a
      // place, and the listing only ever names the deepest one.
      for (const ancestor of ancestorsOf(folder)) if (ancestor !== '') folders.add(ancestor)
    }
    return [ROOT_VALUE, ...[...folders].sort()]
  }, [items])
}

/**
 * The component a folder would hand a new document, inherited as the API
 * inherits it: the nearest ancestor with a `defaultSchema` wins, the root
 * included (`effectiveSchemaOf` in `apps/api/src/documents/views.ts`).
 */
function useFolderDefault(
  slug: string,
  env: string,
  locale: string,
  folder: string,
): string | null {
  const chain = useMemo(() => ancestorsOf(folder), [folder])
  const metas = useFolderMetas(slug, env, chain, locale)
  // Nearest first: `chain` is deepest first, so the first opinion wins.
  return metas.find((meta) => meta.data?.defaultSchema)?.data?.defaultSchema ?? null
}
