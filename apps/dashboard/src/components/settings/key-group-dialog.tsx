import { useState, type ComponentProps } from 'react'
import { z } from 'zod'
import { useAccess } from '@/api/hooks/access'
import { useSetKeyGroup } from '@/api/hooks/keys'
import { ApiForm } from '@/components/form/api-form'
import { Field } from '@/components/form/field'
import { useApiForm } from '@/components/form/use-api-form'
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
  DialogTrigger,
} from '@/components/ui/dialog'
import { NativeSelect } from '@/components/ui/native-select'
import { copy } from '@/lib/copy'
import type { components } from '@/api/schema'

type KeyView = components['schemas']['KeyView']

/** The select's empty value is "no group", which the API spells `null`. */
const schema = z
  .object({ group: z.string() })
  .transform(({ group }) => ({ group: group === '' ? null : group }))

interface KeyGroupDialogProps {
  slug: string
  /** A live delivery key: the only kind the API lets change group. */
  apiKey: KeyView
}

/**
 * Moving a delivery key between access groups. Nothing is minted: the key and
 * the site holding it stay as they are, and what it reads changes.
 */
export function KeyGroupDialog({ slug, apiKey }: KeyGroupDialogProps) {
  const [open, setOpen] = useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" aria-label={copy.access.changeGroupLabel(apiKey.name)}>
          {copy.access.changeGroup}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{copy.access.changeGroupTitle}</DialogTitle>
          <DialogDescription>
            <span className="font-medium text-foreground">{apiKey.name}</span>
            {` · ${apiKey.keyId}. ${copy.access.changeGroupDescription}`}
          </DialogDescription>
        </DialogHeader>
        {open ? <KeyGroupBody slug={slug} apiKey={apiKey} onDone={() => setOpen(false)} /> : null}
      </DialogContent>
    </Dialog>
  )
}

function KeyGroupBody({ slug, apiKey, onDone }: KeyGroupDialogProps & { onDone: () => void }) {
  const access = useAccess(slug)
  if (access.isPending) return <LoadingState label={copy.access.loading} rows={1} />
  if (access.isError) {
    return <ErrorState error={access.error} onRetry={() => void access.refetch()} />
  }
  return (
    <KeyGroupForm
      slug={slug}
      apiKey={apiKey}
      groups={access.data.groups.map((group) => group.name)}
      onDone={onDone}
    />
  )
}

function KeyGroupForm({
  slug,
  apiKey,
  groups,
  onDone,
}: KeyGroupDialogProps & { groups: string[]; onDone: () => void }) {
  const setGroup = useSetKeyGroup(slug)
  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { group: apiKey.group ?? '' },
    mutate: ({ group }) => setGroup.mutateAsync({ keyId: apiKey.keyId, group }),
    onSuccess: onDone,
  })

  return (
    <ApiForm form={form} onSubmit={submit} banner={banner}>
      <Field
        control={form.control}
        name="group"
        label={copy.access.keyGroupLabel}
        help={copy.access.keyGroupHelp}
      >
        {(field) => <KeyGroupOptions {...field} groups={groups} />}
      </Field>
      <DialogFooter>
        <DialogClose asChild>
          <Button type="button" variant="outline" disabled={pending}>
            {copy.access.cancel}
          </Button>
        </DialogClose>
        <Button type="submit" disabled={pending}>
          {copy.access.save}
        </Button>
      </DialogFooter>
    </ApiForm>
  )
}

/**
 * The group select both forms draw: no group first, which is what a key is
 * unless somebody puts it in one, then the project's groups by name.
 */
export function KeyGroupOptions({
  groups,
  ...props
}: ComponentProps<typeof NativeSelect> & { groups: readonly string[] }) {
  return (
    <NativeSelect {...props} value={String(props.value ?? '')}>
      <option value="">{copy.access.noGroup}</option>
      {groups.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
    </NativeSelect>
  )
}
