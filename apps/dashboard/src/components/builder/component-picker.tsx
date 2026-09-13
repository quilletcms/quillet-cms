import { XIcon } from 'lucide-react'
import { FieldLayout, type FieldWiring } from '@/components/form/field'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { componentLabel } from '@/lib/components'
import { MAX_BLOCKS } from '@/lib/schema-builder'
import type { components } from '@/api/schema'

type SchemaSummary = components['schemas']['SchemaSummary']

/** What the Reference target's first option says (§3.5). */
export const ANY = 'Any component'

/** The value `Any component` writes, which is the `x-quillet.ref` wildcard. */
const ANY_VALUE = '*'

/** Radix reserves the empty string, and a component's name is never `n:`-led. */
const CHOSEN = (name: string) => `n:${name}`

/** What a block list with nothing allowed is told (§3.5). */
export const NO_BLOCKS = 'Choose at least one component.'

interface Options {
  /** Every component this environment holds, as the library listed them. */
  library: readonly SchemaSummary[]
  /** This component's own name, which two of the three questions exclude. */
  self: string
}

/** The options a target select offers, this component in or out (§3.5, §4.3). */
function targets({ library, self }: Options, includeSelf: boolean): SchemaSummary[] {
  return library.filter((item) => includeSelf || item.name !== self)
}

interface TargetProps extends Options {
  /**
   * Which question is being asked, and therefore which exclusion applies.
   *
   * A **Component** target excludes this component, because embedding yourself
   * has no bottom (§4.3); a **Reference** target includes it and offers
   * "Any component" first, because a pointer does and delivery cuts the depth.
   */
  purpose: 'component' | 'reference'
  value: string
  onChange: (name: string) => void
  error?: string
}

/**
 * Which component a field points at (§3.5).
 *
 * Labelled by `componentLabel` — the title where there is one — because that is
 * the name on every other screen, with the component's own name in mono beside
 * it so the JSON tab and this select are recognisably about the same thing.
 */
export function ComponentTarget({ purpose, value, onChange, error, library, self }: TargetProps) {
  const offered = targets({ library, self }, purpose === 'reference')
  /**
   * What this field already points at, even where the library no longer holds
   * it: a target naming a component somebody has since deleted matched no item
   * and the trigger fell back to "Choose a component" — a control saying the
   * field is empty about a field that is not. The API refuses the `$ref` and
   * the message lands on this control (`model.ts`), so the one thing it must
   * not do is hide what the message is about.
   */
  const stale = value !== '' && value !== ANY_VALUE && !offered.some((item) => item.name === value)
  const items = stale ? [...offered, { name: value, title: null } as SchemaSummary] : offered
  return (
    <FieldLayout label="Target" error={error}>
      {(wiring) => (
        <Select
          // `''` rather than `undefined` for "nothing chosen yet": Radix shows
          // the placeholder for both, and `undefined` makes the select
          // *uncontrolled* until the first pick — which React reports on the
          // console as an uncontrolled-to-controlled change, once per pick,
          // every time anybody chose a target.
          value={value === ANY_VALUE ? ANY_VALUE : value === '' ? '' : CHOSEN(value)}
          onValueChange={(chosen) => onChange(chosen === ANY_VALUE ? ANY_VALUE : chosen.slice(2))}
        >
          <TargetTrigger wiring={wiring} />
          <SelectContent>
            {purpose === 'reference' ? <SelectItem value={ANY_VALUE}>{ANY}</SelectItem> : null}
            {items.map((item) => (
              <SelectItem key={item.name} value={CHOSEN(item.name)}>
                <span>{componentLabel(item)}</span>
                {item.title === null ? null : (
                  <span className="font-mono text-xs text-muted-foreground">{item.name}</span>
                )}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </FieldLayout>
  )
}

/** The trigger, wired to the layout's label, help and error the same way an input is. */
function TargetTrigger({ wiring }: { wiring: FieldWiring }) {
  return (
    <SelectTrigger
      id={wiring.id}
      aria-describedby={wiring['aria-describedby']}
      aria-invalid={wiring['aria-invalid']}
      className="w-full max-w-80"
    >
      <SelectValue placeholder="Choose a component" />
    </SelectTrigger>
  )
}

interface BlocksProps extends Options {
  value: readonly string[]
  onChange: (names: string[]) => void
  error?: string
}

/**
 * Which components a block may be (§3.5), as chips.
 *
 * Chips rather than a multi-select because the answer is a short list somebody
 * builds up and takes from, and because it is bounded: twenty is the most a
 * block list may allow, and a control that can say so is better than one that
 * lets a save discover it.
 */
export function BlockPicker({ value, onChange, error, library, self }: BlocksProps) {
  const choices = targets({ library, self }, false).filter((item) => !value.includes(item.name))
  const full = value.length >= MAX_BLOCKS
  const labelOf = (name: string) =>
    componentLabel(library.find((item) => item.name === name) ?? { name, title: null })

  return (
    <FieldLayout
      label="Allowed components"
      help={`Up to ${MAX_BLOCKS}. A block is one of these, and says which in \`_component\`.`}
      error={error}
    >
      {(wiring) => (
        <div className="flex flex-col gap-2">
          {value.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5">
              {value.map((name) => (
                <li
                  key={name}
                  className="inline-flex items-center gap-1 rounded-4xl border bg-muted/50 py-0.5 pr-1 pl-2.5 text-xs"
                >
                  <span>{labelOf(name)}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${labelOf(name)}`}
                    onClick={() => onChange(value.filter((other) => other !== name))}
                    className="rounded-4xl p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <XIcon aria-hidden="true" className="size-3" />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          {/* Nothing to offer is a state rather than an absent control: a
              refusal that says "choose at least one" over an empty box is a
              screen asking for something it has not offered. */}
          {choices.length === 0 && !full ? (
            <p className="text-sm text-muted-foreground">
              This environment has no other component to allow yet.
            </p>
          ) : null}
          {full || choices.length === 0 ? null : (
            <Select
              // Controlled at `''` throughout, for the reason the Target
              // select carries: this one never holds a value — the chips above
              // are the answer — so it stays on its placeholder rather than
              // being an uncontrolled select that might one day not be.
              value=""
              onValueChange={(chosen) => onChange([...value, chosen.slice(2)])}
            >
              <SelectTrigger
                id={wiring.id}
                aria-describedby={wiring['aria-describedby']}
                aria-invalid={wiring['aria-invalid']}
                className="w-full max-w-80"
              >
                <SelectValue placeholder="Add a component" />
              </SelectTrigger>
              <SelectContent>
                {choices.map((item) => (
                  <SelectItem key={item.name} value={CHOSEN(item.name)}>
                    <span>{componentLabel(item)}</span>
                    {item.title === null ? null : (
                      <span className="font-mono text-xs text-muted-foreground">{item.name}</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
          {full ? (
            <p className="text-xs text-muted-foreground">
              {`A block list may allow at most ${MAX_BLOCKS} components.`}
            </p>
          ) : null}
        </div>
      )}
    </FieldLayout>
  )
}
