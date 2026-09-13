/** The units, each 1024 of the one before — the `bytes` spelling the API's limits are written in. */
const UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const

/**
 * A byte count as a person reads one: `471 KB`, `25 MB`, `4.9 GB`.
 *
 * 1024-based, because that is what the API's own sentences are built from:
 * `ASSET_MAX_BYTES=25mb` is 26 214 400 bytes and the 413 says "25 MB", and the
 * pre-flight refusal in the browser has to say the same number the server
 * would — one formatter, or the two disagree by four per cent at every size.
 *
 * Whole numbers below a megabyte, where a decimal is more precision than the
 * eye reads; one decimal from a megabyte up, with `.0` dropped so a limit set
 * as a round number reads as one.
 */
export function formatBytes(bytes: number): string {
  let value = Math.max(0, bytes)
  let unit = 0
  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }
  const text = unit < 2 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, '')
  return `${text} ${UNITS[unit]}`
}
