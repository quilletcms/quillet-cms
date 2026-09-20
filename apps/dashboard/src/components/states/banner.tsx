import type { ComponentProps, ReactNode } from 'react'
import { cn } from 'cn'
import { CircleAlert, CircleCheck, Info, type LucideIcon } from 'lucide-react'
import { Alert, AlertAction, AlertDescription, AlertTitle } from '@/components/ui/alert'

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
  /**
   * Something to do about it — Reload, Retry, Restore them — drawn in the box
   * under the message, so the two read as one thing (spec §9.2), and outside
   * the live region. A region is read out whole each time it appears, so a
   * button inside one is announced as part of the news every time; with the
   * region on the text alone, the sentence is what interrupts and the button
   * is reached the ordinary way (spec §9.4).
   */
  action?: ReactNode
  /**
   * How this one is announced, when the tone is not the right answer.
   *
   * `error` is `alert` by default, which is right for a failure the person did
   * not ask for. It is wrong for one they did: the test event banner (spec
   * §10.5) reports the button pressed a second ago, at the place the answer
   * appears, and §10.5 spells it `role="status"` for that reason. A prop
   * rather than a `role` from the caller, because the role does not always sit
   * on the element the caller's props reach: with an `action` the live region
   * is the text inside, and a `role` on the box would leave two nested regions
   * announcing the same sentence twice.
   */
  live?: 'alert' | 'status'
}

/**
 * A message about the page, or about the thing the page just tried to do.
 *
 * A failure interrupts — `role="alert"` — because the person is about to act on
 * a screen that did not do what they asked. Information and confirmation wait
 * their turn: `role="status"` is announced politely, after whatever the screen
 * reader was already saying.
 */
export function Banner({
  tone = 'info',
  title,
  children,
  action,
  live: announceAs,
  className,
  'aria-label': label,
  ...props
}: BannerProps) {
  const Icon = ICONS[tone]
  const live = announceAs ?? (tone === 'error' ? 'alert' : 'status')
  const text = (
    <>
      {title ? <AlertTitle>{title}</AlertTitle> : null}
      <AlertDescription>{children}</AlertDescription>
    </>
  )
  return (
    <Alert
      // The box is the region when it holds nothing but the message; with an
      // action in it the region shrinks to the text, so the box carries no
      // role and the wrapper below does. The name follows the role: a label on
      // an element that is not the region names nothing.
      role={action ? undefined : live}
      aria-label={action ? undefined : label}
      variant={tone === 'error' ? 'destructive' : 'default'}
      data-tone={tone}
      className={cn(
        tone === 'success' && 'text-foreground',
        // The action slot is a row under the text rather than the top-right
        // corner the primitive reserves room for: "Restore them" is wider
        // than that corner, and a button over the sentence is no offer.
        action && 'has-data-[slot=alert-action]:pr-2.5',
        className,
      )}
      {...props}
    >
      <Icon aria-hidden="true" />
      {action ? (
        <>
          <div role={live} aria-label={label} className="flex flex-col gap-0.5">
            {text}
          </div>
          <AlertAction className="static col-start-2 mt-1.5 flex flex-wrap items-center gap-2">
            {action}
          </AlertAction>
        </>
      ) : (
        text
      )}
    </Alert>
  )
}
