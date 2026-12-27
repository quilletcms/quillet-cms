import { useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link, useNavigate } from '@tanstack/react-router'
import { Controller, useWatch } from 'react-hook-form'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { ApiError, pathLedMessage } from '@/api/errors'
import { usePutDocument, type DocumentType } from '@/api/hooks/documents'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { useSchemas } from '@/api/hooks/schemas'
import { NewInstanceForm } from '@/components/components/new-instance-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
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
  SCHEMAS_SEGMENT,
  singletonKeyOf,
  SINGLETONS_SEGMENT,
} from '@/lib/key'
import { componentLabel, singletonRefusal } from '@/lib/components'
import {
  NAME,
  NAME_MESSAGE,
  NAME_TAKEN_MESSAGE,
  RESERVED,
} from '@/components/components/component-name'
import { documentPath, type DocumentSearch } from '@/lib/tree'
import { TakenKeysNotice } from './taken-keys-notice'
import { useDocumentSeed } from './use-document-seed'
import { useTakenKeys } from './use-taken-keys'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type SchemaSummary = components['schemas']['SchemaSummary']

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
  /**
   * Something to open the Page branch with, in place of the New menu.
   *
   * For a screen that offers a page and nothing else — Start here's card —
   * and would otherwise need a dialog of its own that drifted from this one.
   */
  renderTrigger?: (openPage: () => void) => ReactNode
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
/** What the New menu makes, and which form answers for it (spec §4.2, §3.4). */
type Kind = 'page' | 'document' | 'instance'

export function NewDocumentDialog({
  project,
  env,
  urlEnv,
  prefix,
  defaultType,
  renderTrigger,
}: NewDocumentDialogProps) {
  const [kind, setKind] = useState<Kind | null>(null)
  const library = useSchemas(project.slug, env)
  const components = library.data?.items ?? []
  // The components the API has told the dashboard are pages (§3.5) — never
  // read off the schema body here, which is exactly the second opinion the
  // API's own flag exists to make unnecessary.
  const pageComponents = components.filter((item) => item.page)
  /**
   * The component an instance — or a page, which is an instance too — is
   * made from, chosen in the dialog rather than carried in from a row on
   * another screen — which is the whole difference between this and the
   * library's own New instance.
   */
  const [component, setComponent] = useState<SchemaSummary | null>(null)
  /** Whether the Component select's last entry has opened its naming step. */
  const [naming, setNaming] = useState(false)
  const openPage = () => {
    setComponent(null)
    setNaming(false)
    setKind('page')
  }

  return (
    <>
      {renderTrigger ? (
        renderTrigger(openPage)
      ) : (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button>
              <Plus aria-hidden="true" />
              New
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {/* First: a page is what most people come to this menu to make, and
                offered whether or not the environment has one yet — the branch
                below says so rather than the entry hiding itself. */}
            <DropdownMenuItem onSelect={openPage}>Page</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => setKind('document')}>Document</DropdownMenuItem>
            {/* Offered whether or not the environment has components: an empty
                list says so inside the dialog, which is a better answer than a
                menu item that is missing for a reason nobody can see. */}
            <DropdownMenuItem
              onSelect={() => {
                setComponent(null)
                setNaming(false)
                setKind('instance')
              }}
            >
              Component instance
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}

      <Dialog
        open={kind !== null}
        onOpenChange={(next) => {
          if (!next) setKind(null)
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {kind === 'page'
                ? 'New page'
                : kind === 'instance'
                  ? 'New component instance'
                  : 'New document'}
            </DialogTitle>
            <DialogDescription>
              {kind === 'page'
                ? 'A document made from a page component, which the editor opens as a form. The key is its address.'
                : kind === 'instance'
                  ? "A document with the component's fields, which the editor opens as a form. The key is its address."
                  : "The key is the document's address: it is what the CLI checks out and what delivery serves."}
            </DialogDescription>
          </DialogHeader>

          {kind === 'document' ? (
            <NewDocumentForm
              project={project}
              env={env}
              urlEnv={urlEnv}
              prefix={prefix}
              defaultType={defaultType}
              onDone={() => setKind(null)}
            />
          ) : kind === 'instance' || kind === 'page' ? (
            <>
              {/* Hidden while naming one, because the select is what the step
                  comes back to and a control that changes under a form is a
                  control nobody trusts. Page has no naming step of its own
                  (below), so this only ever hides the instance branch's. */}
              {naming ? null : kind === 'page' &&
                !library.isPending &&
                pageComponents.length === 0 ? (
                <NoPageComponents project={project} urlEnv={urlEnv} />
              ) : (
                <ComponentChoice
                  components={kind === 'page' ? pageComponents : components}
                  value={component}
                  onChange={setComponent}
                  onCreate={() => setNaming(true)}
                  pending={library.isPending}
                  // Not from the Page branch: a component made here would not
                  // itself be flagged a page — that is the builder's decision,
                  // not this dialog's — so offering it would be a promise the
                  // list this select reads back from could not keep.
                  allowCreate={kind === 'instance'}
                />
              )}
              {/* A singleton has one instance and it lives at a fixed key, so
                  there is no form for a second. The library's row menu never
                  offers "New instance" for one either — this select lists every
                  component, so it is the one that has to say so. */}
              {naming ? (
                <NameAComponent
                  project={project}
                  env={env}
                  taken={components.map((item) => item.name)}
                  onCancel={() => setNaming(false)}
                  onCreated={(made) => {
                    setNaming(false)
                    setComponent(made)
                  }}
                />
              ) : component === null ? null : component.singleton ? (
                <SingletonNote project={project} urlEnv={urlEnv} name={component.name} />
              ) : (
                /* Keyed by the component, so choosing a different one starts a
                   fresh draft rather than leaving the last one's key and title
                   in the boxes. The instance branch's own form, unchanged: a
                   page is bound and seeded exactly as any other instance is
                   (`bindingFor`, `seedFor`), which is the whole of what makes
                   it a branch of this dialog rather than a second one. */
                <NewInstanceForm
                  key={component.name}
                  project={project}
                  env={env}
                  urlEnv={urlEnv}
                  item={component}
                  onDone={() => setKind(null)}
                />
              )}
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  )
}

/**
 * Where to make the environment's first page component, instead of a form
 * that has nothing to offer yet.
 *
 * The Page entry stays in the menu even here rather than hiding itself: a
 * menu item that disappears for a reason nobody can see is one nobody finds
 * their way into. `?kind=page` is what makes this the *seeded* door rather
 * than the generic one: the builder opens with the SEO group already there,
 * which is the whole point of sending somebody here rather than to a blank
 * component.
 */
function NoPageComponents({
  project,
  urlEnv,
}: {
  project: ProjectView
  urlEnv: string | undefined
}) {
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">
        This environment has no page components yet. A page is a document made from a component
        flagged as one.
      </p>
      <Button asChild variant="outline">
        <Link
          to="/p/$project/components/new"
          params={{ project: project.slug }}
          search={{ env: urlEnv, kind: 'page' }}
        >
          New page component
        </Link>
      </Button>
    </div>
  )
}

/**
 * Where a singleton's one instance is, instead of a form to create another.
 *
 * The sentence is `singletonRefusal`, which the key check in this same dialog
 * already uses — one answer for "that key belongs to a singleton", wherever it
 * is reached from.
 */
function SingletonNote({
  project,
  urlEnv,
  name,
}: {
  project: ProjectView
  urlEnv: string | undefined
  name: string
}) {
  const key = singletonKeyOf(name)
  return (
    <div className="flex flex-col items-start gap-3">
      <p className="text-sm text-muted-foreground">{singletonRefusal(name)}</p>
      <Button asChild variant="outline">
        <Link
          to={documentPath(project.slug, key)}
          search={{
            env: urlEnv,
            locale: project.defaultLocale,
            prefix: `${SINGLETONS_SEGMENT}/`,
          }}
        >
          Open instance
        </Link>
      </Button>
    </div>
  )
}

/**
 * Which component the instance is made from.
 *
 * A select rather than the searchable combobox a reference field uses: an
 * environment has as many components as a site has kinds of block, which is a
 * list you read rather than one you search.
 */
const CREATE = '\u0000create'

/**
 * Naming a component where you first need one (spec §4.4).
 *
 * Name and title, and nothing else: the fields are shaped in the builder, and
 * nesting the builder in a dialog — or navigating away to it and losing the
 * half-typed key — are both worse than naming the thing now and shaping it
 * after.
 *
 * A draft with no fields is a legal thing to bind to. The API refuses to
 * *publish* a document whose component was never published
 * (`publishSchemaFirst`); it does not refuse to save one. The cost is that an
 * empty component seeds an empty body, which is where a schema-less document
 * starts anyway.
 */
function NameAComponent({
  project,
  env,
  taken,
  onCancel,
  onCreated,
}: {
  project: ProjectView
  env: string
  taken: readonly string[]
  onCancel: () => void
  onCreated: (made: SchemaSummary) => void
}) {
  const put = usePutDocument(project.slug, env)
  const schema = useMemo(
    () =>
      z.object({
        // The component grammar, not the key grammar: a name becomes a
        // TypeScript interface, so it is narrower. Reused rather than
        // respelled, so a name refused here is refused in New component with
        // the same sentence.
        name: z
          .string()
          .regex(NAME, NAME_MESSAGE)
          .refine((value) => RESERVED[value] === undefined, {
            error: (issue) => RESERVED[String(issue.input)] ?? NAME_MESSAGE,
          })
          .refine((value) => !taken.includes(value), NAME_TAKEN_MESSAGE),
        title: z.string(),
      }),
    [taken],
  )
  const made = useRef<SchemaSummary | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '', title: '' },
    mutate: async ({ name, title }) => {
      await put.mutateAsync({
        key: `${SCHEMAS_SEGMENT}/${name}`,
        locale: project.defaultLocale,
        body: {
          type: 'json',
          // Empty on purpose: the fields are shaped in the builder.
          content: { type: 'object', properties: {} },
          title: title === '' ? null : title,
          message: 'Created',
        },
      })
      // What the select needs to show it as chosen, before the library listing
      // has been read again.
      made.current = {
        name,
        title: title === '' ? null : title,
        fields: 0,
        embeds: [],
        documents: 0,
        singleton: false,
        page: false,
        version: 1,
        publishedVersion: null,
      } as SchemaSummary
    },
    onSuccess: () => {
      if (made.current !== null) onCreated(made.current)
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help="What the key, the generated types and the CLI call it. Its fields are shaped in the builder."
      >
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>
      <Field
        control={form.control}
        name="title"
        label="Title"
        help="Optional — what it is called on screen."
      >
        {(field) => <Input autoComplete="off" {...field} />}
      </Field>
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={pending}>
          Create component
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}

function ComponentChoice({
  components,
  value,
  onChange,
  onCreate,
  pending,
  allowCreate,
}: {
  components: readonly SchemaSummary[]
  value: SchemaSummary | null
  onChange: (next: SchemaSummary | null) => void
  onCreate: () => void
  pending: boolean
  /**
   * Whether "Create a component…" is worth offering.
   *
   * Not from the Page branch: a component made from this select's own escape
   * hatch is a plain draft, unflagged — the API is the only place that says a
   * component is a page (`SchemaSummary.page`), so offering to make one here
   * would be a promise this list could not keep until the builder agreed.
   */
  allowCreate: boolean
}) {
  const id = useId()
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-sm font-medium">
        Component
      </label>
      <Select
        value={value?.name ?? ''}
        onValueChange={(name) => {
          if (name === CREATE) {
            onCreate()
            return
          }
          onChange(components.find((item) => item.name === name) ?? null)
        }}
      >
        <SelectTrigger id={id} disabled={pending}>
          <SelectValue placeholder="Choose a component" />
        </SelectTrigger>
        <SelectContent>
          {components.map((item) => (
            <SelectItem key={item.name} value={item.name}>
              {componentLabel(item)}
            </SelectItem>
          ))}
          {/* Last, and offered even when the list is empty — which is the one
              time it is the only useful entry. A sentinel value because Radix
              reserves the empty string and a component's name is never a
              control character. */}
          {allowCreate ? <SelectItem value={CREATE}>Create a component…</SelectItem> : null}
        </SelectContent>
      </Select>
    </div>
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
      // would have given: arriving in the editor should leave the tree where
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
    documentLocale: useWatch({ control: form.control, name: 'locale' }),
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
