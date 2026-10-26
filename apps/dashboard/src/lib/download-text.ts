/**
 * Hands `text` to the browser as a file called `filename`.
 *
 * A blob URL on an anchor the page clicks for itself, the way the types
 * download already does it: there is no server file to point at, because the
 * string exists only here. The URL is let go of on a later turn, not in the
 * same tick as the click, which cancels the download in Firefox and Safari.
 *
 * A trailing newline, because a file that ends without one is what a shell
 * `cat` into a `.env` mangles, and the value is going into exactly that kind
 * of place.
 */
export function downloadText(filename: string, text: string): void {
  const url = URL.createObjectURL(new Blob([`${text}\n`], { type: 'text/plain;charset=utf-8' }))
  try {
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = filename
    document.body.append(anchor)
    anchor.click()
    anchor.remove()
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
}

/**
 * A name as a file name's stem: lower-cased, anything that is not a letter,
 * digit or hyphen folded to one hyphen, and `fallback` when nothing survives
 * — a key called `***` still needs a file it can be found by.
 */
export function fileStem(name: string, fallback: string): string {
  const stem = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return stem || fallback
}
