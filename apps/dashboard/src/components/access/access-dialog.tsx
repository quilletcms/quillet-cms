import { useId, useMemo } from 'react'
import { Controller } from 'react-hook-form'
import { z } from 'zod'
import { useAccess, useSetLimit, type AccessView, type SetLimitBody } from '@/api/hooks/access'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
import { Banner } from '@/components/states/banner'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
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
import { FieldError, FieldLegend, FieldSet } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { copy } from '@/lib/copy'

type Kind = 'folder' | 'lake'

interface AccessDialogProps {
  slug: string
  kind: Kind
  /** The folder path or the lake name; `null` is a new folder limit, with a Folder input. */
  path: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

/**
 * Who reads one folder or one data lake: every delivery key, or the keys of
 * the groups ticked.
 *
 * The content is unmounted with the dialog, so it opens on what the project
 * holds now rather than on a choice abandoned last time.
 */
export function AccessDialog({ slug, kind, path, open, onOpenChange }: AccessDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {path === null ? copy.access.limitFolder : copy.access.dialogTitle(path)}
          </DialogTitle>
          <DialogDescription>
            {kind === 'lake' ? copy.access.lakeNote : copy.access.folderNote}
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <AccessDialogBody
            slug={slug}
            kind={kind}
            path={path}
            onDone={() => onOpenChange(false)}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

interface BodyProps {
  slug: string
  kind: Kind
  path: string | null
  onDone: () => void
}

/** The form once the project's groups are known: they are what it offers to tick. */
function AccessDialogBody({ slug, kind, path, onDone }: BodyProps) {
  const access = useAccess(slug)
  if (access.isPending) return <LoadingState label={copy.access.loading} rows={2} />
  if (access.isError) {
    return <ErrorState error={access.error} onRetry={() => void access.refetch()} />
  }
  return <AccessForm slug={slug} kind={kind} path={path} access={access.data} onDone={onDone} />
}

/** A typed folder as the API spells one: trimmed, and ending in a slash. */
function asFolder(typed: string): string {
  const trimmed = typed.trim()
  return trimmed === '' || trimmed.endsWith('/') ? trimmed : `${trimmed}/`
}

/**
 * What the fields hold and what the API is sent. `path` is a field only when
 * the dialog asks for a folder; otherwise it is the one the dialog was opened
 * on, and a refusal about it is the banner's. `groups` is sent only for
 * `limited`: the API refuses a public limit that names any.
 */
function limitSchema(kind: Kind, fixedPath: string | null) {
  return z
    .object({
      path: z.string().optional(),
      access: z.enum(['public', 'limited']),
      groups: z.array(z.string()),
    })
    .superRefine((values, ctx) => {
      if (fixedPath === null && asFolder(values.path ?? '') === '') {
        ctx.addIssue({ code: 'custom', path: ['path'], message: copy.access.enterFolder })
      }
    })
    .transform((values): SetLimitBody => {
      const path = fixedPath ?? asFolder(values.path ?? '')
      return values.access === 'public'
        ? { kind, path, access: 'public' }
        : { kind, path, access: 'limited', groups: values.groups }
    })
}

interface AccessFormProps extends BodyProps {
  access: AccessView
}

function AccessForm({ slug, kind, path, access, onDone }: AccessFormProps) {
  const setLimit = useSetLimit(slug)
  const radioId = useId()
  const groupsErrorId = useId()
  const schema = useMemo(() => limitSchema(kind, path), [kind, path])
  const current =
    path === null
      ? undefined
      : access.limits.find((limit) => limit.kind === kind && limit.path === path)
  const names = access.groups.map((group) => group.name)

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: {
      ...(path === null ? { path: '' } : {}),
      access: current ? 'limited' : 'public',
      groups: current?.groups ?? [],
    },
    mutate: (body) => setLimit.mutateAsync(body),
    onSuccess: onDone,
  })

  const chosen = form.watch('access')
  const ticked = form.watch('groups')

  const options = [
    { value: 'public', label: copy.access.publicLabel, help: copy.access.publicHelp },
    { value: 'limited', label: copy.access.limitedLabel, help: copy.access.limitedHelp },
  ] as const

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      {path === null ? (
        <Field
          control={form.control}
          name="path"
          label={copy.access.folderLabel}
          help={copy.access.folderHelp}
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
      ) : null}

      <Controller
        control={form.control}
        name="access"
        render={({ field }) => (
          <FieldSet>
            <FieldLegend variant="label">{copy.access.whoReads}</FieldLegend>
            <div className="flex flex-col gap-2">
              {options.map((option) => (
                // The label wraps the choice and nothing else, and the sentence
                // under it is its description — the new-key form's kinds.
                <div key={option.value} className="flex items-start gap-2 text-sm">
                  <input
                    id={`${radioId}-${option.value}`}
                    type="radio"
                    className="mt-1"
                    name={field.name}
                    value={option.value}
                    checked={field.value === option.value}
                    aria-describedby={`${radioId}-${option.value}-help`}
                    onChange={() => field.onChange(option.value)}
                    onBlur={field.onBlur}
                  />
                  <div>
                    <label htmlFor={`${radioId}-${option.value}`} className="font-medium">
                      {option.label}
                    </label>
                    <p id={`${radioId}-${option.value}-help`} className="text-muted-foreground">
                      {option.help}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </FieldSet>
        )}
      />

      {chosen === 'limited' ? (
        <>
          {names.length === 0 ? (
            <p className="text-sm text-muted-foreground">{copy.access.noGroupsToTick}</p>
          ) : (
            <Controller
              control={form.control}
              name="groups"
              render={({ field, fieldState }) => (
                <FieldSet
                  aria-describedby={fieldState.error?.message ? groupsErrorId : undefined}
                  aria-invalid={fieldState.error?.message ? true : undefined}
                >
                  <FieldLegend variant="label">{copy.access.groupsLegend}</FieldLegend>
                  <div className="flex flex-col gap-2">
                    {names.map((name) => (
                      <label key={name} className="flex items-center gap-2 font-mono text-sm">
                        <input
                          type="checkbox"
                          checked={field.value.includes(name)}
                          onChange={() => {
                            const held = new Set(field.value)
                            if (held.has(name)) held.delete(name)
                            else held.add(name)
                            // In the project's order of groups, however they were ticked.
                            field.onChange(names.filter((one) => held.has(one)))
                          }}
                          onBlur={field.onBlur}
                        />
                        {name}
                      </label>
                    ))}
                  </div>
                  {fieldState.error?.message ? (
                    <FieldError id={groupsErrorId} errors={[fieldState.error]} />
                  ) : null}
                </FieldSet>
              )}
            />
          )}
          {/* Allowed, and said: a limit never turns public by losing its groups. */}
          {ticked.length === 0 ? <Banner tone="info">{copy.access.noneTicked}</Banner> : null}
        </>
      ) : null}

      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            Cancel
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {copy.access.save}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}
