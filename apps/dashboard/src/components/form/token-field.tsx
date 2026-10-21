import type { MouseEvent, ReactNode } from 'react'

/**
 * A chip, its remove button, and the input after them, sized to sit inside the
 * field: a chip is 26 px and the input 28, so one line of either keeps the
 * box at an `Input`'s 32. Shared because both pickers draw the same chips and
 * a chip that grew in one of them would push that field taller than its
 * neighbours.
 */
export const TOKEN_CLASS =
  'flex items-center gap-1.5 rounded-full border bg-background py-0.5 pr-0.5 pl-2.5 text-sm dark:bg-input/30'
export const TOKEN_REMOVE_CLASS = "size-5 rounded-full [&_svg:not([class*='size-'])]:size-3"
/**
 * The input loses everything that made it a box of its own — the field is the
 * box now — and keeps a width it will not shrink under, so a long row of
 * chips pushes it onto a line of its own rather than squeezing it to nothing.
 */
export const TOKEN_INPUT_CLASS =
  'h-7 min-w-24 flex-1 border-0 bg-transparent px-1.5 shadow-none focus-visible:ring-0 aria-invalid:ring-0 dark:bg-transparent'

interface TokenFieldProps {
  /** What has been chosen so far: the picker's chip list, or nothing. */
  tokens: ReactNode
  invalid?: boolean
  /** The borderless text input the chips sit in front of. */
  children: ReactNode
}

/**
 * One bordered box holding the chosen chips and the box you type the next one
 * into — the "token field" of spec §5.5.
 *
 * The border, the focus ring and the invalid ring are drawn here rather than on
 * the input, because the input is only the part of the box after the last chip:
 * a ring around that alone would outline a gap in the middle of the field. The
 * minimum height is an `Input`'s, so the field lines up with the inputs beside
 * it and grows only when the chips wrap.
 *
 * A click anywhere in the box that is not on a control of its own lands in the
 * input, as it would in a plain text box of the same size. The press is kept
 * from blurring the input first, which would close a combobox's popup under
 * the pointer only to open it again. It is a click on the input as well as
 * focus: a combobox that closed after a choice keeps the focus, so focusing it
 * again is nothing new, and only a click says "open".
 */
export function TokenField({ tokens, invalid, children }: TokenFieldProps) {
  function aimAtInput(event: MouseEvent<HTMLDivElement>) {
    if (!(event.target instanceof Element) || event.target.closest('button, input, a')) return
    event.preventDefault()
    const input = event.currentTarget.querySelector('input')
    input?.focus()
    input?.click()
  }

  return (
    <div
      data-slot="token-field"
      data-invalid={invalid ? 'true' : undefined}
      onMouseDown={aimAtInput}
      className="flex min-h-8 w-full min-w-0 cursor-text flex-wrap items-center gap-1 rounded-lg border border-input bg-transparent px-1 py-px transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 data-[invalid=true]:border-destructive data-[invalid=true]:ring-3 data-[invalid=true]:ring-destructive/20 dark:bg-input/30 dark:data-[invalid=true]:border-destructive/50 dark:data-[invalid=true]:ring-destructive/40"
    >
      {tokens}
      {children}
    </div>
  )
}
