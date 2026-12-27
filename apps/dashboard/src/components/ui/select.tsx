'use client'

import * as React from 'react'
import { cn } from 'cn'
import { Select as SelectPrimitive } from 'radix-ui'
import { ChevronDownIcon, CheckIcon, ChevronUpIcon } from 'lucide-react'

/**
 * Stops a select hiding the rest of the page from assistive technology.
 *
 * A Radix `Select` calls `hideOthers` unconditionally while it is open — there
 * is no `modal` prop to say otherwise — so everything outside the listbox gets
 * `aria-hidden`, focusable controls and all. Measured with axe in Chrome: the
 * builder's Type select puts it over seven live nodes and the environment
 * switcher puts it over the entire `#root`. That is `aria-hidden-focus`,
 * serious, on **every select in this dashboard** — about twenty of them — and
 * no audit had ever seen it, because the suite only audited screens with
 * nothing open.
 *
 * This is the trade every menu here already makes and says so in its own
 * comment: `modal={false}`, because hiding the whole screen is the point of a
 * dialog and is the whole screen going quiet for a list of options. Focus is
 * still trapped in the listbox, Escape still closes it, and the scroll lock is
 * untouched.
 *
 * An observer rather than an effect: `hideOthers` runs from inside Radix's own
 * content, which mounts a commit *after* this one, so there is no effect here
 * that is guaranteed to run later than it.
 *
 * Only what *this* select hid. A select opened inside a dialog would otherwise
 * un-hide the page behind that dialog, where hiding it is exactly right — so
 * whatever was already hidden when this one opened is left as it was.
 */
function useNotModal(): { open: boolean; onOpenChange: (next: boolean) => void } {
  const [open, setOpen] = React.useState(false)
  const before = React.useRef<Set<Element>>(new Set())

  React.useEffect(() => {
    if (!open) return
    const strip = () => {
      for (const element of document.querySelectorAll('[data-aria-hidden="true"]')) {
        if (before.current.has(element)) continue
        element.removeAttribute('aria-hidden')
        // The marker too, so the next popup over this one does not read these
        // as "somebody else's" and leave them hidden.
        element.removeAttribute('data-aria-hidden')
      }
    }
    const observer = new MutationObserver(strip)
    observer.observe(document.documentElement, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-aria-hidden'],
    })
    strip()
    return () => observer.disconnect()
    // Radix's own undo runs on close and finds nothing to do, which is what it
    // should find: the attributes are already gone.
  }, [open])

  return {
    open,
    onOpenChange: (next) => {
      // Snapshotted before Radix hides anything: `onOpenChange` is called on
      // the way to opening, and the listbox mounts after it.
      if (next) {
        before.current = new Set(document.querySelectorAll('[data-aria-hidden="true"]'))
      }
      setOpen(next)
    },
  }
}

function Select({ ...props }: React.ComponentProps<typeof SelectPrimitive.Root>) {
  const notModal = useNotModal()
  return (
    <SelectPrimitive.Root
      data-slot="select"
      {...props}
      onOpenChange={(next) => {
        notModal.onOpenChange(next)
        props.onOpenChange?.(next)
      }}
    />
  )
}

function SelectGroup({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return (
    <SelectPrimitive.Group
      data-slot="select-group"
      className={cn('scroll-my-1 p-1', className)}
      {...props}
    />
  )
}

function SelectValue({ ...props }: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />
}

function SelectTrigger({
  className,
  size = 'default',
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: 'sm' | 'default'
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "flex w-fit items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent py-2 pr-2 pl-2.5 text-sm whitespace-nowrap transition-colors outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 data-placeholder:text-muted-foreground data-[size=default]:h-8 data-[size=sm]:h-7 data-[size=sm]:rounded-[min(var(--radius-md),10px)] *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-1.5 dark:bg-input/30 dark:hover:bg-input/50 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="pointer-events-none size-4 text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  )
}

function SelectContent({
  className,
  children,
  position = 'popper',
  align = 'center',
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        data-align-trigger={position === 'item-aligned'}
        className={cn(
          'relative z-50 max-h-(--radix-select-content-available-height) min-w-36 origin-(--radix-select-content-transform-origin) overflow-x-hidden overflow-y-auto rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-[align-trigger=true]:animate-none data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95',
          position === 'popper' &&
            'data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1',
          className,
        )}
        position={position}
        align={align}
        {...props}
      >
        {/* The listbox itself is the scroll container, and the viewport is
            not. Two reasons, both measured. A long list used to scroll inside
            Radix's viewport under its own scroll buttons — at 1024 the Type
            select's twenty-four items are taller than the screen, so a click
            low on the page landed on a scroll button the select never saw.
            And axe's `scrollable-region-focusable` exempts a *combobox popup*
            and nothing else: the viewport is `role="presentation"`, so a
            scrolling viewport is a serious WCAG 2.1.1 violation on every
            select long enough to scroll, while the same scroll on the
            `role="listbox"` content is exempt and correct. Giving the viewport
            a `tabindex` is not the way out — a focusable `presentation` loses
            its role, and the listbox then fails `aria-required-children`. */}
        <SelectPrimitive.Viewport
          data-position={position}
          className="w-full overflow-visible! data-[position=popper]:min-w-(--radix-select-trigger-width)"
        >
          {children}
        </SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  )
}

function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn('px-1.5 py-1 text-xs text-muted-foreground', className)}
      {...props}
    />
  )
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex w-full cursor-default items-center gap-1.5 rounded-md py-1 pr-8 pl-1.5 text-sm outline-hidden select-none focus:bg-accent focus:text-accent-foreground not-data-[variant=destructive]:focus:**:text-accent-foreground data-disabled:pointer-events-none data-disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute right-2 flex size-4 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="pointer-events-none" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  )
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn('pointer-events-none -mx-1 my-1 h-px bg-border', className)}
      {...props}
    />
  )
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "z-10 flex cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon />
    </SelectPrimitive.ScrollUpButton>
  )
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "z-10 flex cursor-default items-center justify-center bg-popover py-1 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon />
    </SelectPrimitive.ScrollDownButton>
  )
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
}
