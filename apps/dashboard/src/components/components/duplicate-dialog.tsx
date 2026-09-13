import { useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useWatch } from 'react-hook-form'
import { z } from 'zod'
import { documentQuery, usePutDocument } from '@/api/hooks/documents'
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
import { componentLabel, copyDescription } from '@/lib/components'
import { SCHEMAS_SEGMENT } from '@/lib/key'
import { componentPath } from '@/lib/tree'
import { NAME, NAME_MESSAGE, NAME_TAKEN_MESSAGE, RESERVED } from './component-name'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']
type SchemaSummary = components['schemas']['SchemaSummary']

interface DuplicateDialogProps {
  project: ProjectView
  /** The environment the copy is written in. */
  env: string
  /** The `?env=` the URL carries, so the builder opens in the same place. */
  urlEnv: string | undefined
  item: SchemaSummary
  /** Every component name already in this environment. */
  names: string[]
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * A component copied under a new name (§6.3).
 *
 * The New component dialog's form with two differences: the name box starts
 * from `<name>-copy`, and the body comes from a read of the source's draft
 * rather than from the emitter — a copy made from a stale cache entry is a copy
 * of something nobody has.
 */
export function DuplicateDialog({
  project,
  env,
  urlEnv,
  item,
  names,
  open,
  onOpenChange,
}: DuplicateDialogProps) {
  const label = componentLabel(item)
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Duplicate {label}</DialogTitle>
          <DialogDescription>
            The fields, the title and the settings of {label}, under a name of their own.
          </DialogDescription>
        </DialogHeader>
        {/* Keyed on the openness, so every opening starts from `<name>-copy`
            rather than from whatever was typed and abandoned last time. */}
        {open ? (
          <DuplicateForm
            project={project}
            env={env}
            urlEnv={urlEnv}
            item={item}
            names={names}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function DuplicateForm({
  project,
  env,
  urlEnv,
  item,
  names,
  onDone,
}: Omit<DuplicateDialogProps, 'open' | 'onOpenChange'> & { onDone: () => void }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const put = usePutDocument(project.slug, env)

  const schema = useMemo(
    () =>
      z.object({
        name: z
          .string()
          .refine((name) => NAME.test(name), NAME_MESSAGE)
          .superRefine((name, ctx) => {
            const reserved = RESERVED[name]
            if (reserved !== undefined) ctx.addIssue({ code: 'custom', message: reserved })
          })
          .refine((name) => !names.includes(name), NAME_TAKEN_MESSAGE),
      }),
    [names],
  )

  const created = useRef<string | null>(null)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { name: `${item.name}-copy` },
    mutate: async ({ name }) => {
      // The draft as the API holds it, not whatever is in the cache.
      const source = await client.fetchQuery(
        documentQuery(project.slug, env, `${SCHEMAS_SEGMENT}/${item.name}`, project.defaultLocale),
      )
      await put.mutateAsync({
        key: `${SCHEMAS_SEGMENT}/${name}`,
        locale: project.defaultLocale,
        body: {
          type: 'json',
          content: source.content,
          title: source.title,
          // In the history rather than only in the diff: a copy nobody
          // remembers making is a component nobody dares delete.
          message: `Duplicated from ${item.name}`,
        },
      })
      created.current = name
    },
    fields: (fields) => {
      const { key, ...rest } = fields
      return key === undefined ? rest : { ...rest, name: key }
    },
    onSuccess: () => {
      onDone()
      if (created.current !== null) {
        void navigate({ to: componentPath(project.slug, created.current), search: { env: urlEnv } })
      }
    },
  })

  // The sentence follows the box, because the key it names is being typed.
  const name = useWatch({ control: form.control, name: 'name' })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="name"
        label="Name"
        help={copyDescription(item.singleton, name)}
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
          Duplicate component
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
