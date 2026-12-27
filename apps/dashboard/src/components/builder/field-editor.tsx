import { useState } from 'react'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { FieldLayout } from '@/components/form/field'
import { Checkbox } from '@/components/ui/checkbox'
import { FieldDescription } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { useLazyModule } from '@/lib/use-lazy-module'
import {
  MAX_PLACEHOLDER_NAME_LENGTH,
  MAX_PLACEHOLDERS,
  placeholderNameProblem,
} from '@/lib/placeholders'
import {
  BUILDER_TYPES,
  CODE_LANGUAGES,
  LEAF_ONLY,
  MAX_HELP_LENGTH,
  MAX_LABEL_LENGTH,
  MAX_NAME_LENGTH,
  nameProblem,
  OFFERS_DEFAULT,
  type BuilderField,
  type BuilderType,
  type ItemKind,
  type TypeGroup,
} from '@/lib/schema-builder'
import { BlockPicker, ComponentTarget, NO_BLOCKS } from './component-picker'
import { LANGUAGE_NAMES, type CodeLanguage } from '@/lib/schema-form/field-spec'
import { DefaultControl } from './default-control'
import {
  BLOCKS_TRANSLATE_WHOLE,
  boundsProblem,
  COMPONENT_TRANSLATES_ITSELF,
  PLURAL_TRANSLATES_EACH_LOCALE,
  defaultProblem,
  optionsProblem,
  templateDefaultProblem,
  retype,
  retypeWarning,
  type BuilderProblems,
} from './model'
import { OptionList } from './option-list'
import type { components } from '@/api/schema'
import type { ReactNode } from 'react'

type SchemaSummary = components['schemas']['SchemaSummary']

/** The type select's groups, in §3.4's order. */
const GROUPS: readonly TypeGroup[] = ['Text', 'Values', 'Media', 'Links', 'Structure']

/** What a list may hold, as the select spells it. */
const ITEM_KINDS: readonly { value: ItemKind; label: string }[] = [
  { value: 'string', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'integer', label: 'Integer' },
  { value: 'boolean', label: 'Boolean' },
]

/** A megabyte, because `maxBytes` is stored in bytes and entered in MB (§3.5). */
const MB = 1024 * 1024

/** What an `accept` entry that is not a MIME type is told — the API's own sentence. */
const ACCEPT_IS_A_MIME_TYPE = 'Use a type like image/png, or a family like image/*.'
const ACCEPT_PATTERN = /^[a-z]+\/(\*|[a-z0-9.+-]+)$/

/** The validator the default is checked with, fetched when a field is open. */
const loadValidate = () => import('@/lib/schema-validate')

interface FieldEditorProps {
  field: BuilderField
  /** The fields this one shares an object with, for the duplicate-name rule. */
  siblings: readonly BuilderField[]
  /** Every component in the environment, for the three target questions. */
  library: readonly SchemaSummary[]
  /** This component's own name, which a Component target may not be. */
  self: string
  /** Whether this field is a group's sub-field: one inline level only (§3.5). */
  nested: boolean
  /** The path this field's server messages are keyed under (§3.9). */
  base: string
  problems: BuilderProblems
  /** Whether the name box should take focus, which a just-added row asks for. */
  autoFocusName?: boolean
  onChange: (next: BuilderField) => void
  /** A group's own field list, drawn by the caller so the recursion has one home. */
  children?: ReactNode
}

/**
 * A field's settings, in §3.4's order and §3.5's per-type shape.
 *
 * The type select is the pivot: changing it keeps name, label, help, required
 * and translatable — the five facts that are about the *field* rather than
 * about its type — and drops everything that does not carry over, because a
 * `maxLength` left behind on a field that is now a Boolean is a keyword the
 * emitter would have to decide whether to write.
 *
 * An embedded **Component** offers none of Label, Help or Translatable: §3.5
 * gives its whole emission as `{ "$ref": "<name>" }`, so those three would be
 * controls that silently throw away what somebody typed.
 */
export function FieldEditor({
  field,
  siblings,
  library,
  self,
  nested,
  base,
  problems,
  autoFocusName = false,
  onChange,
  children,
}: FieldEditorProps) {
  const validate = useLazyModule(loadValidate)
  const set = (patch: Partial<BuilderField>) => onChange({ ...field, ...patch })
  const bare = field.type === 'component'
  /**
   * A type change waiting to be agreed to, or `null`.
   *
   * Held rather than applied because the select fires on the pick and there is
   * no undo anywhere in the builder: a Group's sub-fields, a Block list's
   * allowed components and a Select's options are gone the moment `retype`
   * runs, and removing the same field has always cost a dialog (§3.3).
   */
  const [changingTo, setChangingTo] = useState<BuilderType | null>(null)
  const discards = retypeWarning(field)
  /** The name in the question, for a row whose Name box is still empty. */
  const named = field.name === '' ? 'This field' : field.name

  return (
    <div className="flex flex-col gap-4 border-t pt-4">
      <FieldLayout
        label="Name"
        help="Letters, numbers and underscores; this is the key in the stored body."
        error={
          // Silent while the box is untouched: a field added a moment ago has
          // an empty name because nobody has typed one yet, and a refusal
          // under it would be the screen telling somebody off for arriving.
          field.name === '' ? undefined : (nameProblem(field.name, siblings, field.id) ?? undefined)
        }
      >
        {(wiring) => (
          <Input
            {...wiring}
            autoFocus={autoFocusName}
            value={field.name}
            maxLength={MAX_NAME_LENGTH}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => set({ name: event.target.value })}
            className="max-w-80 font-mono"
          />
        )}
      </FieldLayout>

      {bare ? null : (
        <>
          <FieldLayout
            label="Label"
            help="What the form calls this field. The name is used where it is empty."
            error={problems.at(`${base}.x-quillet.label`)}
          >
            {(wiring) => (
              <Input
                {...wiring}
                value={field.label}
                maxLength={MAX_LABEL_LENGTH}
                onChange={(event) => set({ label: event.target.value })}
                className="max-w-80"
              />
            )}
          </FieldLayout>

          <FieldLayout
            label="Help"
            help="A sentence under the label in the form."
            error={problems.at(`${base}.x-quillet.help`)}
          >
            {(wiring) => (
              <Input
                {...wiring}
                value={field.help}
                maxLength={MAX_HELP_LENGTH}
                onChange={(event) => set({ help: event.target.value })}
              />
            )}
          </FieldLayout>
        </>
      )}

      <FieldLayout label="Type">
        {(wiring) => (
          <Select
            value={field.type}
            onValueChange={(chosen) => {
              const next = chosen as BuilderType
              if (discards === null) onChange(retype(field, next))
              else setChangingTo(next)
            }}
          >
            <SelectTrigger
              id={wiring.id}
              aria-describedby={wiring['aria-describedby']}
              className="w-full max-w-80"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {GROUPS.map((group) => {
                const entries = BUILDER_TYPES.filter(
                  (entry) => entry.group === group && !(nested && LEAF_ONLY.has(entry.value)),
                )
                if (entries.length === 0) return null
                return (
                  <SelectGroup key={group}>
                    <SelectLabel>{group}</SelectLabel>
                    {entries.map((entry) => (
                      <SelectItem key={entry.value} value={entry.value}>
                        {entry.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                )
              })}
            </SelectContent>
          </Select>
        )}
      </FieldLayout>

      <FieldLayout label="Required" help="A body without this field is refused.">
        {(wiring) => (
          <div className="flex">
            <Checkbox
              {...wiring}
              checked={field.required}
              onCheckedChange={(checked) => set({ required: checked === true })}
            />
          </div>
        )}
      </FieldLayout>

      {/* Shown for every type except Component and Block list, where the
          embedded component's own flags apply (§3.4), and Plural text, which
          is always written in each locale. The sentence takes its place
          rather than a checkbox that silently does nothing. */}
      {field.type === 'blocks' || field.type === 'plural' || bare ? (
        <FieldDescription>
          {field.type === 'blocks'
            ? BLOCKS_TRANSLATE_WHOLE
            : field.type === 'plural'
              ? PLURAL_TRANSLATES_EACH_LOCALE
              : COMPONENT_TRANSLATES_ITSELF}
        </FieldDescription>
      ) : (
        <FieldLayout
          label="Translatable"
          help="Off keeps one value across every locale."
          error={problems.at(`${base}.x-quillet.translatable`)}
        >
          {(wiring) => (
            <div className="flex">
              <Checkbox
                {...wiring}
                checked={field.translatable}
                onCheckedChange={(checked) => set({ translatable: checked === true })}
              />
            </div>
          )}
        </FieldLayout>
      )}

      <Constraints
        field={field}
        base={base}
        problems={problems}
        library={library}
        self={self}
        set={set}
      />

      {children}

      {OFFERS_DEFAULT.has(field.type) ? (
        <DefaultControl
          field={field}
          onChange={(next) => set({ default: next })}
          error={
            problems.at(`${base}.default`) ??
            defaultProblem(field, validate) ??
            templateDefaultProblem(field) ??
            undefined
          }
        />
      ) : null}

      {/* The same dialog a removal opens, with what this costs instead. The
          select is already back on the current type while this is open,
          because it is controlled — cancelling is therefore nothing at all. */}
      <ConfirmDialog
        open={changingTo !== null}
        onOpenChange={(open) => {
          if (!open) setChangingTo(null)
        }}
        title={
          field.name === '' ? 'Change this field’s type?' : `Change the type of \`${field.name}\`?`
        }
        target={named}
        description={discards ?? undefined}
        confirmLabel="Change type"
        destructive
        onConfirm={() => {
          if (changingTo !== null) onChange(retype(field, changingTo))
          setChangingTo(null)
        }}
      />
    </div>
  )
}

interface ConstraintProps {
  field: BuilderField
  base: string
  problems: BuilderProblems
  library: readonly SchemaSummary[]
  self: string
  set: (patch: Partial<BuilderField>) => void
}

/** The settings that belong to this type and no other (§3.5). */
function Constraints({ field, base, problems, library, self, set }: ConstraintProps) {
  const number = (value: string): number | undefined =>
    value === '' || Number.isNaN(Number(value)) ? undefined : Number(value)

  switch (field.type) {
    case 'text':
    case 'longtext':
    case 'markdown':
      return (
        <>
          <NumberSetting
            label="Min length"
            value={field.minLength}
            onChange={(next) => set({ minLength: next })}
            error={
              problems.at(`${base}.minLength`) ??
              boundsProblem(field.minLength, field.maxLength) ??
              undefined
            }
          />
          <NumberSetting
            label="Max length"
            value={field.maxLength}
            onChange={(next) => set({ maxLength: next })}
            error={problems.at(`${base}.maxLength`)}
          />
        </>
      )
    case 'richtext':
      return (
        <NumberSetting
          label="Max length"
          help="Of the sanitised HTML the field stores."
          value={field.maxLength}
          onChange={(next) => set({ maxLength: next })}
          error={problems.at(`${base}.maxLength`)}
        />
      )
    case 'code':
      return (
        <>
          <FieldLayout label="Language" error={problems.at(`${base}.x-quillet.language`)}>
            {(wiring) => (
              <Select
                value={field.language}
                onValueChange={(chosen) => set({ language: chosen as CodeLanguage })}
              >
                <SelectTrigger
                  id={wiring.id}
                  aria-describedby={wiring['aria-describedby']}
                  aria-invalid={wiring['aria-invalid']}
                  className="w-full max-w-80"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {/* What it is called, not the key it is stored under: the
                      form beside this one says "JavaScript" over the same
                      field, and this select said `javascript`. */}
                  {CODE_LANGUAGES.map((language) => (
                    <SelectItem key={language} value={language}>
                      {LANGUAGE_NAMES[language]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldLayout>
          <NumberSetting
            label="Max length"
            value={field.maxLength}
            onChange={(next) => set({ maxLength: next })}
            error={problems.at(`${base}.maxLength`)}
          />
        </>
      )
    case 'template':
    case 'plural': {
      const placeholders = (
        <OptionList
          label="Placeholders"
          help={`The names ${field.type === 'plural' ? 'each form' : 'the text'} must hold as {{ name }}: up to ${MAX_PLACEHOLDERS}, each like count or user.name and at most ${MAX_PLACEHOLDER_NAME_LENGTH} characters.`}
          addLabel="Add placeholder"
          options={field.placeholders}
          onChange={(placeholders) => set({ placeholders })}
          maxLength={null}
          refuse={placeholderNameProblem}
          error={problems.at(`${base}.x-quillet.placeholders`)}
        />
      )
      if (field.type === 'plural') return placeholders
      // A template is bounded as text is, so it offers a text field's two
      // bounds: a builder save would otherwise drop the ones it was read with.
      return (
        <>
          <NumberSetting
            label="Min length"
            value={field.minLength}
            onChange={(next) => set({ minLength: next })}
            error={
              problems.at(`${base}.minLength`) ??
              boundsProblem(field.minLength, field.maxLength) ??
              undefined
            }
          />
          <NumberSetting
            label="Max length"
            value={field.maxLength}
            onChange={(next) => set({ maxLength: next })}
            error={problems.at(`${base}.maxLength`)}
          />
          {placeholders}
        </>
      )
    }
    case 'number':
    case 'integer':
      return (
        <>
          <NumberSetting
            label="Minimum"
            value={field.minimum}
            onChange={(next) => set({ minimum: next })}
            error={
              problems.at(`${base}.minimum`) ??
              boundsProblem(field.minimum, field.maximum) ??
              undefined
            }
          />
          <NumberSetting
            label="Maximum"
            value={field.maximum}
            onChange={(next) => set({ maximum: next })}
            error={problems.at(`${base}.maximum`)}
          />
        </>
      )
    case 'select':
      return (
        <OptionList
          options={field.options}
          onChange={(options) => set({ options })}
          error={problems.at(`${base}.enum`) ?? optionsProblem(field.options) ?? undefined}
        />
      )
    case 'image':
    case 'video':
    case 'file':
      return (
        <>
          <OptionList
            label="Accept"
            help="The types an upload may have. Any type the project allows, where this is empty."
            addLabel="Add type"
            max={20}
            options={field.accept}
            onChange={(accept) => set({ accept })}
            error={
              problems.at(`${base}.x-quillet.accept`) ??
              (field.accept.every((entry) => ACCEPT_PATTERN.test(entry))
                ? undefined
                : ACCEPT_IS_A_MIME_TYPE)
            }
          />
          <FieldLayout label="Largest file (MB)" error={problems.at(`${base}.x-quillet.maxBytes`)}>
            {(wiring) => (
              <Input
                {...wiring}
                type="number"
                min={1}
                value={field.maxBytes === undefined ? '' : String(field.maxBytes / MB)}
                onChange={(event) => {
                  const megabytes = number(event.target.value)
                  set({
                    maxBytes: megabytes === undefined ? undefined : Math.round(megabytes * MB),
                  })
                }}
                className="max-w-40"
              />
            )}
          </FieldLayout>
        </>
      )
    case 'reference':
      return (
        <ComponentTarget
          purpose="reference"
          value={field.target}
          onChange={(target) => set({ target })}
          error={problems.at(`${base}.x-quillet.ref`)}
          library={library}
          self={self}
        />
      )
    case 'component':
      return (
        <ComponentTarget
          purpose="component"
          value={field.target}
          onChange={(target) => set({ target })}
          error={problems.at(`${base}.$ref`)}
          library={library}
          self={self}
        />
      )
    case 'list':
      return (
        <>
          <FieldLayout label="Items" help="What every value in the list is.">
            {(wiring) => (
              <Select
                value={field.itemKind}
                onValueChange={(chosen) => set({ itemKind: chosen as ItemKind })}
              >
                <SelectTrigger
                  id={wiring.id}
                  aria-describedby={wiring['aria-describedby']}
                  className="w-full max-w-80"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {ITEM_KINDS.map((kind) => (
                    <SelectItem key={kind.value} value={kind.value}>
                      {kind.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </FieldLayout>
          <ItemBounds field={field} base={base} problems={problems} set={set} />
          <FieldLayout label="Values must be different">
            {(wiring) => (
              <div className="flex">
                <Checkbox
                  {...wiring}
                  checked={field.uniqueItems}
                  onCheckedChange={(checked) => set({ uniqueItems: checked === true })}
                />
              </div>
            )}
          </FieldLayout>
        </>
      )
    case 'blocks':
      return (
        <>
          <BlockPicker
            value={field.blocks}
            onChange={(blocks) => set({ blocks })}
            error={
              problems.at(`${base}.items`) ??
              blockTargetProblem(field.blocks, base, problems) ??
              (field.blocks.length === 0 ? NO_BLOCKS : undefined)
            }
            library={library}
            self={self}
          />
          <ItemBounds field={field} base={base} problems={problems} set={set} />
        </>
      )
    default:
      return null
  }
}

/** Whatever the server said about one of the allowed components (§3.9). */
function blockTargetProblem(
  blocks: readonly string[],
  base: string,
  problems: BuilderProblems,
): string | undefined {
  for (let index = 0; index < blocks.length; index++) {
    const message = problems.at(`${base}.items.oneOf.${index}.$ref`)
    if (message !== undefined) return message
  }
  return undefined
}

/** `minItems` and `maxItems`, which a list and a block list both take. */
function ItemBounds({
  field,
  base,
  problems,
  set,
}: Pick<ConstraintProps, 'field' | 'base' | 'problems' | 'set'>) {
  return (
    <>
      <NumberSetting
        label="Minimum items"
        value={field.minItems}
        onChange={(next) => set({ minItems: next })}
        error={
          problems.at(`${base}.minItems`) ??
          boundsProblem(field.minItems, field.maxItems) ??
          undefined
        }
      />
      <NumberSetting
        label="Maximum items"
        value={field.maxItems}
        onChange={(next) => set({ maxItems: next })}
        error={problems.at(`${base}.maxItems`)}
      />
    </>
  )
}

/** One optional whole number, empty for "no bound at all". */
function NumberSetting({
  label,
  help,
  value,
  onChange,
  error,
}: {
  label: string
  help?: string
  value: number | undefined
  onChange: (next: number | undefined) => void
  error?: string
}) {
  return (
    <FieldLayout label={label} help={help} error={error}>
      {(wiring) => (
        <Input
          {...wiring}
          type="number"
          value={value === undefined ? '' : String(value)}
          onChange={(event) =>
            onChange(event.target.value === '' ? undefined : Number(event.target.value))
          }
          className="max-w-40"
        />
      )}
    </FieldLayout>
  )
}
