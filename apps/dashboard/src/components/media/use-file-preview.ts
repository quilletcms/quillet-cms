import { useEffect, useMemo } from 'react'

/**
 * A blob URL for a picture that is not on the server yet, or `null`.
 *
 * Images only: the dialog draws everything else as its type glyph, and minting
 * a URL for a 40 MB video nobody is going to look at costs memory for nothing.
 * The URL is revoked when the row goes — a dialog opened and closed ten times
 * would otherwise leave ten batches of them pinned for the life of the tab.
 */
export function useFilePreview(file: File): string | null {
  const url = useMemo(
    () => (file.type.startsWith('image/') ? URL.createObjectURL(file) : null),
    [file],
  )

  useEffect(() => {
    return () => {
      if (url) URL.revokeObjectURL(url)
    }
  }, [url])

  return url
}
