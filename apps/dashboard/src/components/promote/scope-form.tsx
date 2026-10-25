import { useId, useState } from 'react'
import { ArrowLeftRight, Plus, X } from 'lucide-react'
import { FieldLayout } from '@/components/form/field'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'
import { copy, MAX_SCOPE_ENTRIES } from '@/lib/copy'
import type { components } from '@/api/schema'

type EnvironmentView = components['schemas']['EnvironmentView']

/** One row of the Folders list: a folder, and the locales of it that are in scope. */
export interface ScopeRow {
  prefix: string
  /** Every project locale means "all of them", which is sent as no `locales` at all. */
  locales: string[]
}

interface ScopeFormProps {
  environments: EnvironmentView[]
  /** The source, from `?from=`. */
  from: string
  /** The target, which is the shell's environment and the switcher's value. */
  to: string
  /** The project's locales, which is what a row may name. */
  locales: string[]
  rows: ScopeRow[]
  /**
   * What the last compare was refused with, keyed the way the API keys it —
   * `scope.0.prefix`, `from` — so a sentence lands on the input it is about.
   */
  fields: Record<string, string>
  pending: boolean
  /**
   * Whether Compare is the screen's one violet button (spec §5.6).
   *
   * It is until a comparison is on screen with a footer that can promote it;
   * from then on the footer's button is the step that moves the work forward,
   * and Compare is outline beside it.
   */
  primary: boolean
  onFrom: (key: string) => void
  onTo: (key: string) => void
  /** Turns the direction round: From becomes To and To becomes From. */
  onSwap: () => void
  onRows: (rows: ScopeRow[]) => void
  onCompare: () => void
}

/**
 * What to compare: two environments and a list of folders (§9.2).
 *
 * Both selects offer every environment, and choosing the one the other side
 * already holds swaps the two, as the button between them does. Comparing an
 * environment with itself is then a choice nobody can make, without hiding the
 * other side's environment: with only two, hiding it left each select a single
 * option and the direction could not be turned round at all. The API's own
 * `Choose a different environment to compare with.` is left for the addresses
 * that arrive already saying it.
 *
 * The folders are a draft until Compare is pressed, and the environments are
 * not: To *is* the environment switcher (§9.1), and a switcher that waited for
 * a submit would be the one control on the screen that lies about where you
 * are. What a compare was actually run with is in the address either way.
 */
export function ScopeForm({
  environments,
  from,
  to,
  locales,
  rows,
  fields,
  pending,
  primary,
  onFrom,
  onTo,
  onSwap,
  onRows,
  onCompare,
}: ScopeFormProps) {
  const fromId = useId()
  const toId = useId()
  const capId = useId()
  const full = rows.length >= MAX_SCOPE_ENTRIES

  return (
    <form
      aria-label="What to compare"
      className="flex flex-col gap-5 rounded-xl border bg-card p-4 sm:p-6"
      onSubmit={(event) => {
        event.preventDefault()
        onCompare()
      }}
    >
      <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
        <div className="flex flex-col gap-2">
          <div className="flex items-end gap-2 sm:gap-3">
            <div className="flex flex-col gap-1.5">
              <label htmlFor={fromId} className="text-xs font-medium text-muted-foreground">
                From
              </label>
              <NativeSelect
                id={fromId}
                value={from}
                className="w-32 sm:w-48"
                aria-invalid={fields.from ? true : undefined}
                onChange={(event) =>
                  event.target.value === to ? onSwap() : onFrom(event.target.value)
                }
              >
                {/* A project with one environment has nothing to compare it
                    with, and From says so by holding nothing. */}
                {from === '' ? <option value="" disabled hidden /> : null}
                {environments.map((environment) => (
                  <option key={environment.id} value={environment.key}>
                    {environment.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="shrink-0 text-muted-foreground"
              aria-label="Swap From and To"
              title="Swap From and To"
              disabled={from === ''}
              onClick={onSwap}
            >
              <ArrowLeftRight aria-hidden="true" />
            </Button>
            <div className="flex flex-col gap-1.5">
              <label htmlFor={toId} className="text-xs font-medium text-muted-foreground">
                To
              </label>
              <NativeSelect
                id={toId}
                value={to}
                className="w-32 sm:w-48"
                onChange={(event) =>
                  event.target.value === from ? onSwap() : onTo(event.target.value)
                }
              >
                {environments.map((environment) => (
                  <option key={environment.id} value={environment.key}>
                    {environment.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
          {fields.from ? (
            <p role="alert" className="text-sm text-destructive">
              {fields.from}
            </p>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <h2 className="text-xs font-medium text-muted-foreground">Folders</h2>
          <div className="flex flex-col gap-4">
            {rows.map((row, index) => (
              <FolderRow
                // The index is the identity here, and deliberately: a row *is*
                // its position — the API keys its refusals `scope.N.prefix` —
                // so a row removed in the middle renumbers everything after it
                // whatever the key says.
                key={index}
                row={row}
                locales={locales}
                error={fields[`scope.${index}.prefix`]}
                removable={rows.length > 1}
                onChange={(next) => onRows(rows.map((was, i) => (i === index ? next : was)))}
                onRemove={() => onRows(rows.filter((_, i) => i !== index))}
              />
            ))}
            <div className="flex flex-wrap items-center gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-disabled={full || undefined}
                aria-describedby={full ? capId : undefined}
                onClick={() => {
                  if (full) return
                  onRows([...rows, { prefix: '', locales }])
                }}
              >
                <Plus aria-hidden="true" />
                Add folder
              </Button>
              {/* Always rendered, so the reason a button stopped working is not a
                  sentence that appears at the moment it is needed and is therefore
                  never announced. */}
              <p id={capId} hidden={!full} className="text-xs text-muted-foreground">
                {copy.promote.maxFolders}
              </p>
            </div>
          </div>
        </div>
      </div>

      <div className="flex justify-end border-t pt-4">
        <Button type="submit" variant={primary ? 'default' : 'outline'} disabled={pending}>
          Compare
        </Button>
      </div>
    </form>
  )
}

interface FolderRowProps {
  row: ScopeRow
  locales: string[]
  error?: string
  removable: boolean
  onChange: (row: ScopeRow) => void
  onRemove: () => void
}

/**
 * One folder and the locales of it.
 *
 * Unchecking the last locale is refused rather than obeyed: an entry with no
 * locales at all is not a narrower scope, it is a scope that can match nothing,
 * and the API has no such body to send. The refusal is the sentence §9.2 gives
 * it, under the group, and the box stays as it was.
 */
function FolderRow({ row, locales, error, removable, onChange, onRemove }: FolderRowProps) {
  const [refused, setRefused] = useState(false)
  const refusalId = useId()
  const localesId = useId()

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start gap-2">
        {/* Each field keeps its own label, "Folder", for whoever is told which
            field they are in; on screen the column's "Folders" says it once. */}
        <div className="min-w-0 flex-1 [&_[data-slot=field-label]]:sr-only">
          <FieldLayout label="Folder" error={error}>
            {(wiring) => (
              <Input
                {...wiring}
                placeholder={copy.promote.folderPlaceholder}
                autoComplete="off"
                spellCheck={false}
                value={row.prefix}
                onChange={(event) => onChange({ ...row, prefix: event.target.value })}
              />
            )}
          </FieldLayout>
        </div>
        {removable ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="mt-0.5"
            onClick={onRemove}
            aria-label={`Remove ${row.prefix === '' ? 'the whole environment' : row.prefix}`}
          >
            <X aria-hidden="true" />
            Remove
          </Button>
        ) : null}
      </div>

      {/* A group rather than a fieldset, so the label and the boxes can share
          one muted line: a legend will not sit in a row beside its fields. */}
      <div
        role="group"
        aria-labelledby={localesId}
        aria-describedby={refused ? refusalId : undefined}
        aria-invalid={refused || undefined}
        className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground"
      >
        <span id={localesId}>Locales</span>
        {locales.map((locale) => (
          <LocaleBox
            key={locale}
            locale={locale}
            checked={row.locales.includes(locale)}
            onChange={(checked) => {
              if (!checked && row.locales.length === 1) {
                setRefused(true)
                return
              }
              setRefused(false)
              onChange({
                ...row,
                locales: checked
                  ? locales.filter((one) => one === locale || row.locales.includes(one))
                  : row.locales.filter((one) => one !== locale),
              })
            }}
          />
        ))}
        <p id={refusalId} hidden={!refused} className="w-full text-destructive">
          {copy.promote.keepOneLocale}
        </p>
      </div>
    </div>
  )
}

function LocaleBox({
  locale,
  checked,
  onChange,
}: {
  locale: string
  checked: boolean
  onChange: (checked: boolean) => void
}) {
  const id = useId()
  return (
    <div className="flex items-center gap-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(next) => onChange(next === true)} />
      <label htmlFor={id} className="font-mono text-xs">
        {locale}
      </label>
    </div>
  )
}
