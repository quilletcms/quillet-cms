/** `bytes`-package spellings, written here rather than adding the package. */
const UNITS: Record<string, number> = {
  b: 1,
  kb: 1024,
  mb: 1024 ** 2,
  gb: 1024 ** 3,
  tb: 1024 ** 4,
}

/** `25mb` → 26214400; a bare integer is bytes; anything else is `null`. */
export function parseByteSize(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)\s*([kmgt]?b)?\s*$/i.exec(text)
  if (!match) return null
  const unit = UNITS[(match[2] ?? 'b').toLowerCase()]
  return Math.floor(Number(match[1]) * unit)
}

/** `26214400` → `25 MB`; one decimal when it is not whole, so `4.9 GB` reads as it should. */
export function formatBytes(bytes: number): string {
  // One step per unit `parseByteSize` accepts, or a quota written as `2tb`
  // comes back to the person who set it as `2048 GB`.
  const steps: [string, number][] = [
    ['TB', UNITS.tb],
    ['GB', UNITS.gb],
    ['MB', UNITS.mb],
    ['KB', UNITS.kb],
  ]
  for (const [label, size] of steps) {
    if (bytes >= size) {
      const value = bytes / size
      const rounded = Math.round(value * 10) / 10
      return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded.toFixed(1)} ${label}`
    }
  }
  return `${bytes} B`
}
