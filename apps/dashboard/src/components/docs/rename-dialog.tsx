import { useMemo, useRef } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { z } from 'zod'
import { ApiError, inUseMessage, isApiError } from '@/api/errors'
import { useRenameDocument } from '@/api/hooks/documents'
import { referencesQuery } from '@/api/hooks/references'
import { ApiForm } from '@/components/form/api-form'
import { Banner } from '@/components/states/banner'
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
import { copy } from '@/lib/copy'
import { TakenKeysNotice } from './taken-keys-notice'
import { IN_USE_MESSAGE } from './use-referrers'
import { useTakenKeys } from './use-taken-keys'
import {
  folderOf,
  isValidKey,
  KEY_MESSAGE,
  KEY_TAKEN_MESSAGE,
  KEYS_UNCHECKED_MESSAGE,
} from '@/lib/key'
import { documentPath, type DocumentSearch, type TreeDocument } from '@/lib/tree'
import type { Referrers } from './use-referrers'
import type { components } from '@/api/schema'

type ProjectView = components['schemas']['ProjectView']

interface RenameDialogProps {
  project: ProjectView
  env: string
  urlEnv: string | undefined
  document: TreeDocument
  /**
   * What points at this document. A rename is a copy and a delete, so a
   * document something points at cannot be renamed either — and the half that
   * would fail is the delete, which is the worst possible moment to find out.
   * The row asks, once somebody reaches for an action, and hands the answer
   * to the dialog and the menu alike.
   */
  referrers: Referrers
  /**
   * A refusal the key itself makes — a singleton's instance (§6.6) — or `null`.
   *
   * Passed in as well as said in the menu because F2 opens this dialog without
   * going through the menu at all: a singleton renamed is a document naming a
   * component with no instance where the API expects one.
   */
  fixed: string | null
  /** Controlled by the row: the menu and F2 are both ways of opening this. */
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where focus goes when the dialog closes — the row, as the tree decides. */
  onCloseAutoFocus?: (event: Event) => void
  /** The rename went through, to `to`; said before the editor is sent there. */
  onRenamed?: (to: string) => void
}

/**
 * Renaming, which the API cannot do: a document *is* its key.
 *
 * So this copies and deletes, and says so — plainly, with both keys spelled
 * out. The sentence about history is the part people would otherwise discover
 * afterwards: versions belong to the old key and stay there, which is a real
 * cost and not a footnote.
 *
 * No trigger of its own: the row renders the menu item and the hidden button
 * F2 reaches, and this is the dialog both of them open.
 */
export function RenameDialog({
  project,
  env,
  urlEnv,
  document,
  referrers,
  fixed,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onRenamed,
}: RenameDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent onCloseAutoFocus={onCloseAutoFocus}>
        <RenameForm
          project={project}
          env={env}
          urlEnv={urlEnv}
          document={document}
          referrers={referrers}
          fixed={fixed}
          onDone={() => onOpenChange(false)}
          onRenamed={onRenamed}
        />
      </DialogContent>
    </Dialog>
  )
}

function RenameForm({
  project,
  env,
  urlEnv,
  document,
  referrers,
  fixed,
  onDone,
  onRenamed,
}: Pick<
  RenameDialogProps,
  'project' | 'env' | 'urlEnv' | 'document' | 'referrers' | 'fixed' | 'onRenamed'
> & {
  onDone: () => void
}) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const rename = useRenameDocument(project.slug, env)
  const renamed = useRef<{ key: string; to: string; search: DocumentSearch } | null>(null)
  // The editor opens in the project's default locale where the document has
  // one, because that is the copy everything else falls back to.
  const openIn = document.locales.includes(project.defaultLocale)
    ? project.defaultLocale
    : document.locales[0]

  // Every key in the environment, in every locale. A rename is a `PUT` followed
  // by a `DELETE`, so renaming onto an occupied key would overwrite that
  // document's head and then delete the one being moved — two documents in,
  // one out, and no way back. Refused here, before either request.
  const keys = useTakenKeys(project.slug, env)

  const schema = useMemo(
    () =>
      z.object({
        key: z
          .string()
          .refine(isValidKey, KEY_MESSAGE)
          .refine((key) => key !== document.key, 'This is already the key of this document.')
          // `keys.ready` first: an empty set is what a listing that is still
          // draining and a listing that failed both look like, so without it
          // this refine passes precisely when it checked nothing. Submit is
          // disabled in both cases, so the message is a backstop rather than
          // something a person is expected to read.
          .refine(
            (key) => keys.ready && !keys.taken.has(key),
            keys.ready ? KEY_TAKEN_MESSAGE : KEYS_UNCHECKED_MESSAGE,
          ),
      }),
    [document.key, keys.ready, keys.taken],
  )

  const { form, submit, banner, pending } = useApiForm({
    schema,
    defaultValues: { key: document.key },
    mutate: async ({ key }) => {
      // Read again, here, rather than trusting the count this dialog opened
      // with: the first half of a rename is a `PUT` to the new key, and a
      // reference that appeared in the meantime would leave that copy behind
      // with the original still under its old key. A listing that cannot be
      // read at all stops the rename too — the one thing worse than refusing a
      // rename that would have worked is making one that should not have.
      const { usedBy } = await queryClient.fetchQuery({
        ...referencesQuery(project.slug, env, document.key, project.defaultLocale),
        staleTime: 0,
      })
      if (usedBy.length > 0) {
        // Through the same dressing the API's own refusal gets, so the sentence
        // is the same one whichever end of the rename discovered it.
        throw withProgress(
          new ApiError(409, 'in_use', IN_USE_MESSAGE, {}, usedBy),
          [],
          document.key,
        )
      }

      const moved: string[] = []
      try {
        await rename.mutateAsync({
          from: document.key,
          to: key,
          locales: document.locales,
          onMoved: (locale) => moved.push(locale),
        })
      } catch (error) {
        // Rethrown rather than swallowed, so the form still treats this as a
        // failed submit — but carrying how far it got, because "it failed" and
        // "it half happened" are different things to be told.
        throw withProgress(error, moved, document.key)
      }
      // The new key's own folder, which is where the tree has to be for the
      // renamed document to be on screen — a rename that moves a document into
      // another folder moves the tree with it.
      renamed.current = {
        key,
        to: documentPath(project.slug, key),
        search: { env: urlEnv, locale: openIn, prefix: folderOf(key) },
      }
    },
    onSuccess: () => {
      if (renamed.current) onRenamed?.(renamed.current.key)
      onDone()
      if (renamed.current) void navigate(renamed.current)
    },
  })

  // Watched rather than read on submit: the sentence below names the key being
  // typed, so the person reads the consequence of the thing in front of them.
  const target = form.watch('key')

  return (
    <>
      <DialogHeader>
        <DialogTitle>Rename this document</DialogTitle>
        <DialogDescription>
          Renaming creates{' '}
          <strong className="font-medium text-foreground">{target || 'the new key'}</strong> with
          the current content of every locale and deletes{' '}
          <strong className="font-medium text-foreground">{document.key}</strong>. Version history
          stays with the old key and is not carried over.
        </DialogDescription>
      </DialogHeader>

      <ApiForm form={form} onSubmit={submit} banner={banner}>
        {/* `status` rather than `alert`: nothing has been attempted yet. It is
            the state of the document, said before anybody types a key. */}
        {/* The fixed key first, because it is the reason that cannot be
            removed by going and editing something else. */}
        {(fixed ?? referrers.refusal) === null ? null : (
          <Banner tone="info">{fixed ?? referrers.refusal}</Banner>
        )}
        <TakenKeysNotice keys={keys} />
        <Field
          control={form.control}
          name="key"
          label="New key"
          help={`${document.locales.length === 1 ? 'One locale' : `${document.locales.length} locales`} will be moved: ${document.locales.join(', ')}.`}
        >
          {(field) => <Input autoComplete="off" spellCheck={false} {...field} />}
        </Field>
        <DialogFooter>
          <DialogClose asChild>
            <Button type="button" variant="outline" disabled={pending}>
              Cancel
            </Button>
          </DialogClose>
          {/* Not just the mutation: a rename that cannot be checked against the
              environment's keys is the one that overwrites a document and then
              deletes the original. */}
          <Button
            type="submit"
            disabled={pending || !keys.ready || referrers.blocked || fixed !== null}
          >
            Rename
          </Button>
        </DialogFooter>
      </ApiForm>
    </>
  )
}

/**
 * The failure, plus which locales made it across.
 *
 * A rename that stops halfway leaves both keys in place, and the only useful
 * thing to say is exactly which locales are now where — anything vaguer leaves
 * the person to go and look.
 */
function withProgress(error: unknown, moved: string[], from: string): unknown {
  // The referrers by name where there are any: a rename is refused for exactly
  // the same reason a delete is, and "remove those references first" is only
  // useful with the list of where from.
  const named = isApiError(error) ? inUseMessage(error) : copy.somethingWentWrong
  if (moved.length === 0) {
    return isApiError(error) && named !== error.message
      ? new ApiError(error.status, error.code, named, error.fields, error.usedBy)
      : error
  }
  const message = named
  const status = isApiError(error) ? error.status : 0
  const code = isApiError(error) ? error.code : 'rename_failed'
  return new ApiError(
    status,
    code,
    `${message} ${moved.join(', ')} moved to the new key; the rest are still under ${from}, so both keys now exist.`,
    {},
  )
}
