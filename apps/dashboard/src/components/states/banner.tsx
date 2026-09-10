import type { ComponentProps, ReactNode } from 'react'
import { cn } from 'cn'
import { CircleAlert, CircleCheck, Info, type LucideIcon } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'

export type BannerTone = 'error' | 'info' | 'success'

/**
 * The second carrier of the tone, because colour is never the only one
 * (spec §9.4): red and green are the same banner to a person who cannot tell
 * them apart, and to anybody reading in bright sunlight.
 *
 * `aria-hidden`, because the icon repeats what the sentence and the `role`
 * already say — a screen reader announcing "circle alert" before the message
 * would be noise, not information.
 */
const ICONS: Record<BannerTone, LucideIcon> = {
  error: CircleAlert,
  info: Info,
  success: CircleCheck,
}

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
  const Icon = ICONS[tone]
  return (
    <Alert
      role={tone === 'error' ? 'alert' : 'status'}
      variant={tone === 'error' ? 'destructive' : 'default'}
      data-tone={tone}
      className={cn(tone === 'success' && 'text-foreground', className)}
      {...props}
    >
      <Icon aria-hidden="true" />
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>{children}</AlertDescription>
    </Alert>
  )
}
