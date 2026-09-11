import { useCallback, useMemo, useRef, useState } from 'react'
import { useNavigate } from '@tanstack/react-router'
import { Plus } from 'lucide-react'
import { z } from 'zod'
import { usePutDocument } from '@/api/hooks/documents'
import { DocumentBody } from '@/components/editor/document-body'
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
import { FieldDescription, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { type Problem } from '@/lib/json-schema-problems'
import { documentPath } from '@/lib/tree'
import { useLazyModule } from '@/lib/use-lazy-module'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

/** The folder every schema lives in; the name is the rest of the key. */
const SCHEMAS_PREFIX = '_schemas/'

/**
 * The grammar, which is narrower than a key's: a schema's name becomes a
 * TypeScript interface in the generated `.d.ts`, so dots and underscores —
 * legal in a key — would have to be mangled on the way there.
 *
 * Character for character `SCHEMA_NAME_PATTERN` in
 * `apps/api/src/schemas/schema-key.ts`, so that being told twice is not being
 * told two different things. The names that pattern accepts and the API still
 * refuses — `ref` and `schemas`, which the generated module already uses — are
 * left to the API: it answers with `key`, which lands under this field.
 */
const NAME = /^[a-z0-9][a-z0-9-]*$/

const NAME_MESSAGE = 'Use lowercase letters, digits and dashes — landing-hero.'

/** What to say under a name this environment already has a schema for. */
const NAME_TAKEN_MESSAGE = 'A schema with this name already exists in this environment.'

/** What the editor starts from: the smallest schema that refuses anything. */
const STARTING_POINT = JSON.stringify(
  { type: 'object', properties: {}, additionalProperties: false },
  null,
  2,
)

/** The prefix the API keys a body's field errors under (spec §9.3). */
const CONTENT = 'content.'

/**
 * The meta-schema and the validator it runs on, fetched when the dialog opens:
 * together they are the weight of the schemas page several times over, and
 * the page's table never needs them. Until they arrive the body is simply
 * unchecked, which is the same fact the description under it already states —
 * the server has the final word.
 */
const loadMeta = () => import('@/lib/meta-schema')

interface NewSchemaDialogProps {
  project: ProjectView
  /** The environment the schema is created in. */
  env: string
  /** The `?env=` the URL carries, so the editor opens in the same place. */
  urlEnv: string | undefined
  /** Every schema name already in this environment. */
  names: string[]
}

/**
 * A new schema, which is a name and a body.
 *
 * Unlike a new document, the body is asked for here rather than left empty: an
 * empty schema is `{}`, which describes nothing and validates everything, so
 * arriving in the editor with one would be arriving with nothing done. The
 * starting point is the smallest schema that has an opinion — an object with no
 * properties and no room for any — and the work is adding to it.
 *
 * Unmounted with the dialog, so every opening starts from that rather than from
 * whatever was typed and abandoned last time.
 */
export function NewSchemaDialog({ project, env, urlEnv, names }: NewSchemaDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm">
          <Plus aria-hidden="true" />
          New schema
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>New schema</DialogTitle>
          <DialogDescription>
            A schema says what a document's content may contain. It is stored as the document{' '}
            <code>_schemas/&lt;name&gt;</code> and edited like any other.
          </DialogDescription>
        </DialogHeader>
        <NewSchemaForm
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

function NewSchemaForm({
  project,
  env,
  urlEnv,
  names,
  onDone,
}: NewSchemaDialogProps & { onDone: () => void }) {
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)

  const [body, setBody] = useState(STARTING_POINT)
  // What the editor parsed, rather than a second parse of the same text: the
  // editor has already done the work, and parsing again could — with a
  // duplicate key, a number that does not round-trip — send something other
  // than what was checked.
  const [parsed, setParsed] = useState<{ valid: boolean; value: unknown }>({
    valid: true,
    value: JSON.parse(STARTING_POINT),
  })
  // What the server said about the body, kept until the body changes. The
  // client's own problems are derived; these are not, because nothing here can
  // work out again what a server refused.
  const [refused, setRefused] = useState<Problem[]>([])

  // Stable, and it has to be: the editor reports the parse from an effect keyed
  // on the callback it was given, so a fresh closure every render would be a
  // fresh effect every render — and this one sets state, which renders again.
  const onValidity = useCallback(
    (valid: boolean, value?: unknown) => setParsed({ valid, value }),
    [],
  )
  const onChange = useCallback((value: string) => {
    setBody(value)
    // A refusal is about the body that was sent, so the first edit after it is
    // what clears it.
    setRefused([])
  }, [])

  const meta = useLazyModule(loadMeta)
  const problems = useMemo(
    () => (parsed.valid ? [...(meta?.metaProblems(parsed.value) ?? []), ...refused] : []),
    [meta, parsed, refused],
  )

  const schema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .refine((name) => NAME.test(name), NAME_MESSAGE)
          // Before the request, not after it: `PUT` is an upsert, so the API
          // would answer this with a 200 and a schema that used to be
          // somebody else's.
          .refine((name) => !names.includes(name), NAME_TAKEN_MESSAGE),
      }),
    [names],
  )

  // Where to go once the API has agreed the schema exists. Held rather than
  // recomputed, because `onSuccess` is not handed the values that were sent.
  const created = useRef<string | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: '' },
    mutate: async ({ name }) => {
      const key = `${SCHEMAS_PREFIX}${name}`
      // In the project's default locale: a schema is not translated content,
      // and the API reads the default locale's copy as the one in force.
      await put.mutateAsync({
        key,
        locale: project.defaultLocale,
        body: { type: 'json', content: parsed.value },
      })
      created.current = key
    },
    fields: (fields) => {
      // `content.<path>` belongs under the editor that holds the body, not
      // under any input, so it is taken out and listed there. `key` is about
      // the name: the API knows this document by its key and the person typed
      // a name, and a message under a field they never saw is a message lost.
      const listed: Problem[] = []
      const rest: Record<string, string> = {}
      for (const [path, message] of Object.entries(fields)) {
        if (path.startsWith(CONTENT)) listed.push({ path: path.slice(CONTENT.length), message })
        else if (path === 'key') rest.name = message
        else rest[path] = message
      }
      setRefused(listed)
      return rest
    },
    onSuccess: () => {
      onDone()
      if (created.current) {
        void navigate({
          to: documentPath(project.slug, created.current),
          search: { env: urlEnv, locale: project.defaultLocale, prefix: SCHEMAS_PREFIX },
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
        {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
      </Field>

      {/* Label, help, control, problems — the same order a `Field` lays out,
          done by hand because the control is an editor rather than an input and
          has no id to point a label at. Its own `aria-label` names it. */}
      <div className="flex flex-col gap-2">
        <FieldLabel asChild>
          <p>Schema</p>
        </FieldLabel>
        {/* "As you type" only once that is true: until the meta-schema has
            arrived — and for good if its chunk failed to load — nothing here
            checks anything, and the sentence must not claim otherwise. */}
        <FieldDescription>
          JSON Schema 2020-12.{' '}
          {meta === null
            ? 'The server has the final word.'
            : 'Checked against the specification as you type; the server has the final word.'}
        </FieldDescription>
        <div className="h-64">
          <DocumentBody
            type="json"
            value={body}
            label="Schema"
            onChange={onChange}
            onValidity={onValidity}
            // Marked as well as listed (plan Task 2). The editor here is a
            // quarter of the dialog and the paths are dotted and unprefixed —
            // exactly what `locate` walks — so a list on its own would leave
            // somebody hunting for `properties.a.type` by eye in text they are
            // halfway through typing.
            diagnostics={problems}
          />
        </div>
        {problems.length > 0 ? <ProblemList problems={problems} /> : null}
      </div>

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        {/* Disabled while the body is not JSON or not a schema: the API would
            refuse it, and a round trip is a slow way to be told something the
            page already knows. */}
        <Button type="submit" disabled={pending || !parsed.valid || problems.length > 0}>
          Create schema
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}

/**
 * Everything wrong with the body, in one list under it.
 *
 * The count is the live region and the rows are not, which is what
 * `editor/schema-errors.tsx` does with the same list on the other screen. Polite
 * rather than assertive, because the list changes on every keystroke while
 * somebody is typing a schema — and only the count, because a region holding
 * the rows would re-read every one of them each time a character lands.
 */
function ProblemList({ problems }: { problems: Problem[] }) {
  return (
    <section aria-label="Problems" className="flex flex-col gap-1">
      <div role="status" aria-live="polite">
        <p className="text-sm font-medium text-destructive">
          {problems.length === 1
            ? '1 problem in this schema'
            : `${problems.length} problems in this schema`}
        </p>
      </div>
      <ul className="flex flex-col gap-1 text-sm text-destructive">
        {problems.map((problem) => (
          <li key={`${problem.path}:${problem.message}`}>
            {problem.path ? <code className="font-mono text-xs">{problem.path}</code> : null}
            {problem.path ? ' — ' : null}
            {problem.message}
          </li>
        ))}
      </ul>
    </section>
  )
}
