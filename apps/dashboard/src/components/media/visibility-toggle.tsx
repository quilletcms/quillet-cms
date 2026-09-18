import { NativeSelect } from '@/components/ui/native-select'

export type AssetVisibility = 'public' | 'private'

/**
 * What each choice means, said where it is made.
 *
 * The private sentence is careful about what it claims. A signed link is a
 * bearer token for as long as it lives, so "only people you share it with" —
 * the sentence a product would like to write here — would promise a per-reader
 * check this system does not make. What is true is both halves of what a
 * signed link is: it expires, and until it does anyone holding it can open the
 * file. Saying only the first half is the screen letting somebody believe
 * "private" means "checked".
 */
const HELP: Record<AssetVisibility, string> = {
  public: 'Anyone with the link can open this file.',
  private:
    'Opened through links that expire after a few hours. Anyone holding a link can open the ' +
    'file until it expires.',
}

/**
 * Public or private, wherever a file's privacy is chosen: inside the upload
 * dialog for a batch about to go up, and on the details sheet for one file
 * already here.
 *
 * One control, so the two screens cannot come to describe the same choice in
 * two different sentences — which is what happened to the empty state's
 * "every uploaded file is public" between slice 3 and this one.
 */
export function VisibilityToggle({
  value,
  onChange,
  id = 'visibility',
}: {
  value: AssetVisibility
  onChange: (next: AssetVisibility) => void
  id?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        Visibility
      </label>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value as AssetVisibility)}
      >
        <option value="public">Public</option>
        <option value="private">Private</option>
      </NativeSelect>
      {/* `status` rather than plain text: switching the select changes what the
          control means, and a sighted reader sees that instantly while a screen
          reader would otherwise be told only that the value changed. */}
      <p role="status" className="text-xs text-muted-foreground">
        {HELP[value]}
      </p>
    </div>
  )
}
