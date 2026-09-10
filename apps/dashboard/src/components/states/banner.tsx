import type { ComponentProps, ReactNode } from 'react'
import { cn } from 'cn'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export type BannerTone = 'error' | 'info' | 'success'

interface BannerProps extends Omit<ComponentProps<'div'>, 'title'> {
  tone?: BannerTone
  title?: ReactNode
  children: ReactNode
}

/**
 * A message about the page, or about the thing the page just tried to do.
 *
 * A failure interrupts — `role="alert"` — because the person is about to act on
 * a screen that did not do what they asked. Information and confirmation wait
 * their turn: `role="status"` is announced politely, after whatever the screen
 * reader was already saying.
 */
export function Banner({ tone = 'info', title, children, className, ...props }: BannerProps) {
  return (
    <Alert
      role={tone === 'error' ? 'alert' : 'status'}
      variant={tone === 'error' ? 'destructive' : 'default'}
      data-tone={tone}
      className={cn(tone === 'success' && 'text-foreground', className)}
      {...props}
    >
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}
