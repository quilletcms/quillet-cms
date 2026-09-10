import * as React from 'react'
import { cn } from 'cn'
import { ChevronDownIcon } from 'lucide-react'

/**
 * A plain `<select>`, styled to match `Input`.
 *
 * The Radix `Select` next door is the richer control and stays the default for
 * anything that needs a checkmark, a group heading or a scroll area. This one
 * exists for the short, closed lists — an environment, a role — where the
 * platform's own control is the better answer: it is a real form element, so it
 * submits, labels and announces without any plumbing, and on a phone it opens
 * the operating system's picker rather than a div pretending to be one.
 */
function NativeSelect({ className, children, ...props }: React.ComponentProps<'select'>) {
  return (
    <div className="relative w-fit">
      <select
        data-slot="native-select"
        className={cn(
          'h-8 w-full appearance-none rounded-lg border border-input bg-transparent py-1 pr-8 pl-2.5 text-base transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 md:text-sm dark:bg-input/30',
          className,
        )}
        {...props}
      >
        {children}
      </select>
      <ChevronDownIcon
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 right-2 size-4 -translate-y-1/2 text-muted-foreground"
      />
    </div>
  )
}

export { NativeSelect }
