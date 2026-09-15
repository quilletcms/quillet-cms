import { useEffect, useState } from 'react'

/**
 * A blob URL for a picture that is not on the server yet, or `null`.
 *
 * Images only: the dialog draws everything else as its type glyph, and minting
 * a URL for a 40 MB video nobody is going to look at costs memory for nothing.
 * The URL is revoked when the row goes — a dialog opened and closed ten times
 * would otherwise leave ten batches of them pinned for the life of the tab.
 */
export function useFilePreview(file: File): string | null {
  const [url, setUrl] = useState<string | null>(null)

  useEffect(() => {
    if (!file.type.startsWith('image/')) {
      // Not deriving state from other state — this effect exists purely to
      // own the create/revoke pairing below, and a non-image file has no URL
      // to pair, so there is nothing here to "move to render".
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setUrl(null)
      return
    }
    // Creating the URL here and revoking it in this same effect's cleanup —
    // rather than, say, minting it in a `useMemo` and revoking it from a
    // second, separate effect — is what makes the pairing atomic under
    // StrictMode's mount→cleanup→remount: a `useMemo` draft of this hook
    // measurably leaked the first of the two blobs StrictMode mints, because
    // the resource was split from its own cleanup (see file-preview.test.tsx).
    const made = URL.createObjectURL(file)
    setUrl(made)
    return () => {
      URL.revokeObjectURL(made)
      setUrl(null)
    }
  }, [file])

  return url
}
