import { useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { usePutDocument } from '@/api/hooks/documents'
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
import { Input } from '@/components/ui/input'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { emitSchema, newComponent } from '@/lib/schema-builder'
import { componentPath } from '@/lib/tree'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/**
 * The grammar, which is narrower than a key's: a component's name becomes a
 * TypeScript interface in the generated `.d.ts`, so dots and underscores —
 * legal in a key — would have to be mangled on the way there. Character for
 * character `SCHEMA_NAME_PATTERN` in `apps/api/src/schemas/schema-key.ts`, so
 * being told twice is not being told two different things.
 */
const NAME = /^[a-z0-9][a-z0-9-]*$/
const NAME_MESSAGE = 'Use lowercase letters, digits and dashes — landing-hero.'
const NAME_TAKEN_MESSAGE = 'A component with this name already exists in this environment.'

/**
 * The names the API refuses whatever the grammar says, because the generated
 * module already uses them (§8.7, §3.9).
 *
 * Said here rather than left to the 422 for the one that is *new* — `link`,
 * which nobody would guess — and for the four that were always reserved,
 * because a round trip buys nothing. The *casing* rule is deliberately not
 * mirrored: only the server knows for certain that `faq-item` and `faqItem`
 * generate the same interface, so that one stays a 422 and lands under this
 * same field.
 */
const RESERVED: Record<string, string> = {
  ref: '`ref` is reserved for the generated types.',
  schemas: '`schemas` is reserved for the generated types.',
  asset: '`asset` is reserved for the generated types.',
  'resolved-asset': '`resolved-asset` is reserved for the generated types.',
  link: '`link` is reserved for the generated types.',
}

interface NewComponentDialogProps {
  project: ProjectView
  /** The environment the component is created in. */
  env: string
  /** The `?env=` the URL carries, so the builder opens in the same place. */
  urlEnv: string | undefined
  /** Every component name already in this environment. */
  names: string[]
}

/**
 * A new component, which is a name and nothing else (§3.1).
 *
 * Unlike the schema dialog it replaces, no body is asked for: the fields are
 * what the builder is *for*, and a modal with a JSON editor in it was asking
 * somebody to do the work twice — once badly, in a box a quarter the size of
 * the screen they were about to land on.
 *
 * Unmounted with the dialog, so every opening starts from an empty box rather
 * than from whatever was typed and abandoned last time.
 */
export function NewComponentDialog({ project, env, urlEnv, names }: NewComponentDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          New component
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New component</DialogTitle>
          <DialogDescription>
            A component is stored as the document <code>_schemas/&lt;name&gt;</code> and edited with
            the builder.
          </DialogDescription>
        </DialogHeader>
        <NewComponentForm
          project={project}
          env={env}
          urlEnv={urlEnv}
          names={names}
          onDone={() => setOpen(false)}
        />
      </DialogContent>
    </Dialog>
  )
}

function NewComponentForm({
  project,
  env,
  urlEnv,
  names,
  onDone,
}: NewComponentDialogProps & { onDone: () => void }) {
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)

  const schema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .refine((name) => NAME.test(name), NAME_MESSAGE)
          // A sentence per name rather than one about the set, so somebody who
          // typed `link` is told what `link` is, not handed a list.
          .superRefine((name, ctx) => {
            const reserved = RESERVED[name]
            if (reserved !== undefined) ctx.addIssue({ code: 'custom', message: reserved })
          })
          // Before the request, not after it: `PUT` is an upsert, so the API
          // would answer this with a 200 and a component that used to be
          // somebody else's.
          .refine((name) => !names.includes(name), NAME_TAKEN_MESSAGE),
      }),
    [names],
  )

  // Where to go once the API has agreed the component exists. Held rather than
  // recomputed, because `onSuccess` is not handed the values that were sent.
  const created = useRef<string | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '' },
    mutate: async ({ name }) => {
      // In the project's default locale: a component is not translated content,
      // and the API reads the default locale's copy as the one in force.
      await put.mutateAsync({
        key: `${SCHEMAS_SEGMENT}/${name}`,
        locale: project.defaultLocale,
        // The smallest component the builder can open, written by the emitter
        // rather than spelled out here — so "what an empty component is" has
        // one definition and the round-trip tests already cover it.
        body: { type: 'json', content: emitSchema(newComponent()), message: 'Created' },
      })
      created.current = name
    },
    fields: (fields) => {
      // The API knows this document by its key and the person typed a name; a
      // message under a field they never saw is a message lost.
      const { key, ...rest } = fields
      return key === undefined ? rest : { ...rest, name: key }
    },
    onSuccess: () => {
      onDone()
      if (created.current !== null) {
        void navigate({
          to: componentPath(project.slug, created.current),
          search: { env: urlEnv },
        })
      }
    },
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help="Lowercase letters, digits and dashes; this becomes the type name."
      >
        {(field) => <Input autoComplete="off" spellCheck={false} autoFocus {...field} />}
      </Field>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          Create component
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
