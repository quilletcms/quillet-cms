import type { ComponentProps } from 'react'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'

interface SubmitButtonProps extends ComponentProps<typeof Button> {
  pending: boolean
  /** What the button does: "Sign in". */
  idle: string
  /** What it is doing while the request is out: "Signing in…". */
  busy: string
}

/**
 * A form's submit button, which says the form is working on the button that
 * started it (spec §6.5).
 *
 * The visible label changes while pending, and so does the accessible name —
 * the simpler of the two options spec §7.1 allows. Nothing queries a submit
 * button by name mid-flight, and a disabled button that still says "Sign in"
 * would be telling a screen reader something the screen no longer does.
 */
export function SubmitButton({
  pending,
  idle,
  busy,
  className,
  disabled,
  ...buttonProps
}: SubmitButtonProps) {
  return (
    <Button {...buttonProps} type="submit" disabled={pending || disabled} className={className}>
      {pending ? (
        <>
          <Loader2 aria-hidden="true" data-icon="inline-start" className="animate-spin" />
          {busy}
        </>
      ) : (
        idle
      )}
    </Button>
  )
}
