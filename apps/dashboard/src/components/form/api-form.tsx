import type { FormEventHandler, ReactNode } from 'react'
import { FormProvider, type FieldValues, type UseFormReturn } from 'react-hook-form'
import { Banner } from '@/components/states/banner'

interface ApiFormProps<TIn extends FieldValues, TOut> {
  /** Straight from `useApiForm`; `TOut` differs from `TIn` when the schema transforms. */
  form: UseFormReturn<TIn, unknown, TOut>
  onSubmit: FormEventHandler<HTMLFormElement>
  banner: string | null
  children: ReactNode
}

/**
 * The form element every screen submits through: the banner above the fields,
 * then the fields (spec §9.2). Above, because a message about the whole
 * submission that sits below the button is a message read after the decision.
 */
export function ApiForm<TIn extends FieldValues, TOut>({
  form,
  onSubmit,
  banner,
  children,
}: ApiFormProps<TIn, TOut>) {
  return (
    <FormProvider {...form}>
      {/* `noValidate`: otherwise the browser's own tooltip fires first and the
          zod message — the one written for a person — never gets shown. */}
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        {banner ? (
          <Banner tone="error" data-testid="form-banner">
            {banner}
          </Banner>
        ) : null}
        {children}
      </form>
    </FormProvider>
  )
}
