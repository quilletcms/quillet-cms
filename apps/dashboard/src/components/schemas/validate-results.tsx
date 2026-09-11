import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useValidateSchema } from '@/api/hooks/schemas'
import { EmptyState } from '@/components/states/empty-state'
import { ErrorState } from '@/components/states/error-state'
import { LoadingState } from '@/components/states/loading-state'
import { Button } from '@/components/ui/button'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet'
import { folderOf } from '@/lib/key'
import { documentPath } from '@/lib/tree'
import type { components } from '@/api/schema'

type ValidateResult = components['schemas']['ValidateResult']

interface ValidateResultsProps {
  slug: string
  /** The environment the check runs in. */
  env: string
  /** The `?env=` the URL carries, so a link out of here stays put. */
  urlEnv: string | undefined
  name: string
}

/**
 * Every document a schema is in force for, checked at once, beside the table
 * rather than instead of it.
 *
 * A sheet because a report is consulted and dismissed: the answer to "is
 * anything broken" is read against the list of schemas, and a screen of its own
 * would mean leaving that list to find out.
 *
 * The check runs when the sheet opens and not before. It is a job with a cost —
 * the API re-validates every bound document — so it is asked for, never done on
 * the way past.
 */
export function ValidateResults({ slug, env, urlEnv, name }: ValidateResultsProps) {
  const [open, setOpen] = useState(false)
  const validate = useValidateSchema(slug, env)
  const { mutate, reset } = validate

  // On open rather than in the click handler, so that closing and opening again
  // re-runs the check: the point of coming back is that something was fixed.
  useEffect(() => {
    if (!open) return
    reset()
    mutate({ name })
  }, [open, name, mutate, reset])

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        {/* Named after the schema: a column of identical "Validate all" buttons
            is a column nobody reading with a screen reader can tell apart. */}
        <Button variant="outline" size="sm" aria-label={`Validate all ${name} documents`}>
          Validate all
        </Button>
      </SheetTrigger>
      <SheetContent side="right" className="gap-0 overflow-y-auto">
        <SheetHeader>
          <SheetTitle>Validation results</SheetTitle>
          <SheetDescription>
            Every document {name} is in force for, checked against the draft schema.
          </SheetDescription>
        </SheetHeader>

        {validate.isError ? (
          <ErrorState
            error={validate.error}
            onRetry={() => validate.mutate({ name })}
            className="m-4"
          />
        ) : /* Idle counts as loading: the effect above starts the check in the
              same commit the sheet opens in, so the gap is a frame, and a
              branch of its own would be a state nobody ever sees. */
        !validate.isSuccess ? (
          <LoadingState label="Checking the documents" rows={3} className="p-4" />
        ) : validate.data.results.length === 0 ? (
          <EmptyState
            title="No documents use this schema"
            description="Bind a document to it from the document's metadata, or make it a folder's default, and this is where the check will report."
            className="m-4"
          />
        ) : (
          <ul className="divide-y border-t">
            {validate.data.results.map((result) => (
              <Result
                key={`${result.key}@${result.locale}`}
                slug={slug}
                urlEnv={urlEnv}
                result={result}
              />
            ))}
          </ul>
        )}
      </SheetContent>
    </Sheet>
  )
}

/**
 * One document's verdict.
 *
 * The first message only, and deliberately: a report is a list of places to go,
 * and a document with nine problems still needs opening to fix any of them —
 * which is what the link is for. The rest are in the editor, under the fields
 * they belong to.
 *
 * "Valid" is a word rather than a colour, because a tick in green is not a
 * verdict to anybody who cannot tell green from red (spec §9.4).
 */
function Result({
  slug,
  urlEnv,
  result,
}: {
  slug: string
  urlEnv: string | undefined
  result: ValidateResult
}) {
  const first = Object.values(result.fields)[0]
  return (
    <li className="flex flex-col gap-1 px-4 py-3">
      <Link
        to={documentPath(slug, result.key)}
        search={{ env: urlEnv, locale: result.locale, prefix: folderOf(result.key) }}
        className="w-fit rounded-sm font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {result.key} ({result.locale})
      </Link>
      {result.valid ? (
        // Not muted: a verdict is the point of the row, and grey on the
        // sheet's own background is the one pair in this dashboard that does
        // not clear AA (axe, `e2e/schemas.spec.ts`).
        <p className="text-sm">Valid</p>
      ) : (
        <p className="text-sm text-destructive">{first ?? 'Does not match the schema.'}</p>
      )}
    </li>
  )
}
