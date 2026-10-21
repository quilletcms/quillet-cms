import { useId, useMemo, useState, type ComponentProps } from 'react'
import { cn } from 'cn'
import { X } from 'lucide-react'
import { useLocales, type LocaleView } from '@/api/hooks/locales'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { copy } from '@/lib/copy'
import { useKeepInView } from '@/lib/use-keep-in-view'
import { localeName } from './locale-fields'
import {
  TOKEN_CLASS,
  TOKEN_INPUT_CLASS,
  TOKEN_REMOVE_CLASS,
  TokenField,
} from '@/components/form/token-field'
import type { FieldWiring } from '@/components/form/field'

/** What the popup says instead of options, in the three states that have none. */
export const LOADING = 'Loading locales…'
export const FAILED = 'Could not load the list of locales.'
export const NO_MATCH = 'No locales match.'

interface LocalePickerProps {
  /** The chosen tags, in the order they were chosen — which is the order the API keeps. */
  value: string[]
  onChange: (next: string[]) => void
  onBlur?: () => void
  /** The field's label, so the chip list and the popup can say what they are lists of. */
  label: string
  wiring: FieldWiring
}

/**
 * Which locales a project has, chosen from the catalogue.
 *
 * A combobox over `GET /locales` with the choices as chips in the same box, built by
 * hand exactly as `ref-picker.tsx` is and for the same reasons: cmdk pins
 * `aria-expanded` to `true`, and two hundred entries is a list you type into
 * rather than scroll. Search is by English name, native name or tag,
 * case-insensitively, and a locale already chosen is not offered twice.
 *
 * `aria-controls` is there only while the list is — ARIA 1.2 calls it
 * required on a combobox, and an IDREF pointing at an element that was never
 * rendered is a promise to a screen reader that cannot be kept. `ref-picker`
 * makes the same trade, and a test pins it: do not "fix" it by pointing at a
 * listbox that is not on the page.
 *
 * The catalogue's four states are the picker's, not the form's. While it
 * loads the chips are drawn from the tags alone and stay removable; when it
 * fails the sentence goes under the field, wired as a description of the
 * box, with a way to try again — a banner would make a failed list look like
 * a failed save, and a form that locked up would keep somebody from removing
 * a locale because a different request did not come back.
 */
export function LocalePicker({ value, onChange, onBlur, label, wiring }: LocalePickerProps) {
  const locales = useLocales()
  const baseId = useId()
  const listId = `${baseId}-listbox`
  const failedId = `${baseId}-failed`
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  /** Which option the keyboard is on, or `null` for none — where an opened list starts. */
  const [active, setActive] = useState<number | null>(null)

  const catalogue = locales.data
  const matches = useMemo(() => {
    if (!catalogue) return []
    const needle = typed.trim().toLowerCase()
    return catalogue.filter(
      (locale) =>
        !value.includes(locale.tag) &&
        (needle === '' ||
          locale.tag.toLowerCase().includes(needle) ||
          locale.name.toLowerCase().includes(needle) ||
          locale.nativeName.toLowerCase().includes(needle)),
    )
  }, [catalogue, typed, value])

  // Open with nothing to offer is not expanded: there is no list to point
  // `aria-controls` at, and saying otherwise would announce a listbox that is
  // not there. The panel still says why it is empty.
  const expanded = open && matches.length > 0
  const popup = useKeepInView<HTMLDivElement>(open, matches.length)
  const at = active === null ? null : Math.min(active, matches.length - 1)
  const optionId = (index: number) => `${listId}-${index}`

  function close() {
    setOpen(false)
    setTyped('')
    setActive(null)
  }

  function choose(locale: LocaleView) {
    onChange([...value, locale.tag])
    close()
  }

  function remove(tag: string) {
    onChange(value.filter((chosen) => chosen !== tag))
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      // Nothing to aim at is not somewhere to aim: over an empty list — the
      // catalogue still loading, a search that matched nothing — the ends of
      // the list are `0` and `-1`, and `-1` survives into
      // `aria-activedescendant` as an id belonging to no element once the
      // options arrive.
      if (matches.length === 0) return
      // The first arrow lands on an end of the list: Down on the first, Up on the last.
      if (at === null) {
        setActive(event.key === 'ArrowDown' ? 0 : matches.length - 1)
        return
      }
      const step = event.key === 'ArrowDown' ? 1 : -1
      setActive(Math.max(0, Math.min(matches.length - 1, at + step)))
      return
    }
    if (event.key === 'Enter' && expanded && at !== null) {
      // Only with an option under the keyboard: Enter in a box somebody has
      // merely tabbed into belongs to the form.
      event.preventDefault()
      const locale = matches[at]
      if (locale) choose(locale)
      return
    }
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      close()
    }
  }

  const announcement = !open
    ? ''
    : locales.isPending
      ? LOADING
      : locales.isError
        ? FAILED
        : matches.length === 0
          ? NO_MATCH
          : ''
  const describedBy =
    [wiring['aria-describedby'], locales.isError ? failedId : null].filter(Boolean).join(' ') ||
    undefined

  const chips =
    value.length > 0 ? (
      <ul aria-label={`Chosen ${label.toLowerCase()}`} className="flex flex-wrap gap-1">
        {value.map((tag) => {
          const name = localeName(tag, catalogue)
          return (
            <li key={tag} className={TOKEN_CLASS}>
              <span>{name}</span>
              {/* The tag once, not twice, which is `DefaultLocaleSelect`'s
                  rule for the same reason: `localeName` falls back to the tag
                  while the catalogue is not there to ask — and stays there
                  when it failed to load — so a chip would otherwise read
                  "en-US en-US", the same word in two type sizes. */}
              {name === tag ? null : (
                <span className="font-mono text-xs text-muted-foreground">{tag}</span>
              )}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className={TOKEN_REMOVE_CLASS}
                aria-label={`Remove ${name}`}
                onClick={() => remove(tag)}
              >
                <X aria-hidden="true" />
              </Button>
            </li>
          )
        })}
      </ul>
    ) : null

  return (
    <div className="flex flex-col gap-2">
      {/* The popup hangs under the whole token field, chips and all, rather
          than under the part of it that is the input. */}
      <div className="relative">
        <TokenField tokens={chips} invalid={wiring['aria-invalid']}>
          <Input
            {...wiring}
            role="combobox"
            aria-describedby={describedBy}
            aria-expanded={expanded}
            aria-controls={expanded ? listId : undefined}
            aria-autocomplete="list"
            aria-activedescendant={expanded && at !== null ? optionId(at) : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Search by name or tag"
            className={TOKEN_INPUT_CLASS}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value)
              setOpen(true)
              // Typing is aiming: the best match is the one Enter should take.
              setActive(0)
            }}
            onFocus={() => setOpen(true)}
            onClick={() => setOpen(true)}
            // A click on an option would otherwise blur the box first and close
            // the list out from under the pointer — see `onMouseDown` below.
            onBlur={() => {
              close()
              onBlur?.()
            }}
            onKeyDown={onKeyDown}
          />
        </TokenField>

        {/* Mounted with the field and filled when there is something to say,
            never mounted with its message already in it. Visually hidden
            because the same sentence is drawn in the popup below. */}
        <p role="status" aria-live="polite" className="sr-only">
          {announcement}
        </p>

        {open ? (
          <div
            ref={popup}
            className="absolute top-full right-0 left-0 z-20 mt-1 rounded-md border bg-popover p-1 shadow-md"
          >
            <p
              aria-hidden="true"
              className="px-2 py-1.5 text-sm text-muted-foreground empty:hidden"
            >
              {announcement}
            </p>
            {expanded ? (
              <ul
                id={listId}
                role="listbox"
                aria-label={label}
                className="max-h-60 overflow-y-auto"
              >
                {matches.map((locale, index) => (
                  <li
                    key={locale.tag}
                    id={optionId(index)}
                    role="option"
                    // The option the keyboard is on, which is what this
                    // attribute means for a combobox whose focus stays in the
                    // box (APG's own rule). Never a chosen locale: those are
                    // filtered out of the offers, and the chips are where they
                    // are shown.
                    aria-selected={index === at}
                    className={cn(
                      'cursor-default rounded-sm px-2 py-1.5',
                      index === at && 'bg-muted',
                    )}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(locale)}
                  >
                    <span className="block truncate text-sm">{locale.name}</span>
                    {/* Full contrast on the active row, as `ref-picker` does. */}
                    <span
                      dir={locale.direction}
                      className={cn(
                        'block truncate text-xs',
                        index === at ? 'text-foreground' : 'text-muted-foreground',
                      )}
                    >
                      {locale.nativeName} · {locale.tag}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
      </div>

      {locales.isError ? (
        <p id={failedId} className="flex flex-wrap items-center gap-x-2 text-sm text-destructive">
          {FAILED}
          <Button
            type="button"
            variant="link"
            size="sm"
            className="h-auto p-0"
            onClick={() => void locales.refetch()}
          >
            {copy.tryAgain}
          </Button>
        </p>
      ) : null}
    </div>
  )
}

type DefaultLocaleSelectProps = Omit<ComponentProps<'select'>, 'children'> &
  FieldWiring & {
    /** The chosen locales, which are the only ones a default may be. */
    locales: string[]
    catalogue: LocaleView[] | undefined
  }

/**
 * Which of the chosen locales every other one falls back to.
 *
 * A native select rather than a second combobox: the list is the handful the
 * person just chose, and the platform's own control labels and announces
 * itself. The current value is kept as an option even after its chip is
 * removed, so the rule "keep the default or move it first" is a message the
 * form can show rather than a value that silently jumped.
 */
export function DefaultLocaleSelect({ locales, catalogue, ...field }: DefaultLocaleSelectProps) {
  const current = typeof field.value === 'string' ? field.value : ''
  const options = current === '' || locales.includes(current) ? locales : [current, ...locales]
  return (
    <NativeSelect {...field}>
      {options.length === 0 ? <option value="">Choose the locales first</option> : null}
      {options.map((tag) => {
        // The tag once, not twice: `localeName` falls back to the tag, which
        // is what the chips want and what this format would repeat — while
        // the catalogue loads, and for a tag it turns out not to hold.
        const name = localeName(tag, catalogue)
        return (
          <option key={tag} value={tag}>
            {name === tag ? tag : `${name} (${tag})`}
          </option>
        )
      })}
    </NativeSelect>
  )
}
