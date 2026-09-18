import { FieldLayout } from '@/components/form/field'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import type { AssetUseValue } from '@/lib/asset-use'

/** The API's own bound on both sentences, so the box refuses what the save would. */
const MAX_LENGTH = 500

/** The same object without one key — absent, which is what "inherit" is written as. */
function omit(use: AssetUseValue, key: keyof AssetUseValue): AssetUseValue {
  const rest = { ...use }
  delete rest[key]
  return rest
}

interface AssetUseFieldsProps {
  /** Prefix for the ids this group mints, so two file fields on one form do not collide. */
  id: string
  use: AssetUseValue
  /** The file's own description, or `null` when it has none. */
  defaultAlt: string | null
  onChange: (next: AssetUseValue) => void
}

/**
 * What *this* use of a file says about it (spec §1).
 *
 * The file's name, its description and its visibility belong to the file and
 * are edited on the Media sheet; these three belong to the place it is used, so
 * two pages showing one photo can describe it differently and a third can mark
 * it decorative without touching either.
 *
 * The two clears are deliberately asymmetric. An emptied *description* stays as
 * `alt: ''` — an explicit empty is a decision this use made, and dropping the
 * key would silently re-inherit the file's — while an emptied *caption* is
 * removed, because there is no caption to inherit and absent and empty would
 * mean the same thing while leaving a key in the body.
 */
export function AssetUseFields({ id, use, defaultAlt, onChange }: AssetUseFieldsProps) {
  const decorative = use.decorative === true
  const inherits = use.alt === undefined

  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <div className="flex items-center gap-2">
        <Checkbox
          id={`${id}-decorative`}
          checked={decorative}
          onCheckedChange={(on) =>
            onChange(on === true ? { ...use, decorative: true } : omit(use, 'decorative'))
          }
        />
        <label htmlFor={`${id}-decorative`} className="text-sm">
          Decorative image
        </label>
      </div>

      {decorative ? (
        // Said here rather than left to be guessed: the file is shared, and
        // somebody marking one use decorative is entitled to know they have
        // not just removed the description from every other page.
        <p className="text-xs text-muted-foreground">
          No description is announced for this use. Other uses of this file keep theirs.
        </p>
      ) : (
        <>
          <div className="flex items-center gap-2">
            <Checkbox
              id={`${id}-inherits`}
              checked={inherits}
              onCheckedChange={(on) =>
                onChange(on === true ? omit(use, 'alt') : { ...use, alt: '' })
              }
            />
            <label htmlFor={`${id}-inherits`} className="text-sm">
              Use default description
            </label>
          </div>
          {inherits ? (
            <p className="text-xs text-muted-foreground">
              {defaultAlt === null || defaultAlt === ''
                ? 'This file has no default description.'
                : `Default: ${defaultAlt}`}
            </p>
          ) : (
            <FieldLayout label="Description for this use">
              {(wiring) => (
                <Input
                  {...wiring}
                  value={use.alt ?? ''}
                  maxLength={MAX_LENGTH}
                  onChange={(event) => onChange({ ...use, alt: event.target.value })}
                />
              )}
            </FieldLayout>
          )}
        </>
      )}

      <FieldLayout label="Caption">
        {(wiring) => (
          <Input
            {...wiring}
            value={use.caption ?? ''}
            maxLength={MAX_LENGTH}
            onChange={(event) =>
              onChange(
                event.target.value === ''
                  ? omit(use, 'caption')
                  : { ...use, caption: event.target.value },
              )
            }
          />
        )}
      </FieldLayout>
    </div>
  )
}
