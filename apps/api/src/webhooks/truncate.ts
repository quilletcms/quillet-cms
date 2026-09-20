/** How much of a response is read before the rest is abandoned (§6.3). */
export const READ_CAP_BYTES = 1024 * 1024

/** How much of it is kept as the row's `response`. */
export const STORED_BYTES = 4096

/**
 * The body up to `cap` bytes, then cancelled: the status decides the outcome
 * and the body is only kept for the log, so nothing past that is worth the
 * memory.
 */
export async function readCapped(
  body: ReadableStream<Uint8Array> | null,
  cap: number,
): Promise<Buffer> {
  if (!body) return Buffer.alloc(0)
  const reader = body.getReader()
  const chunks: Buffer[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(Buffer.from(value))
      size += value.byteLength
      if (size >= cap) {
        await reader.cancel()
        break
      }
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks).subarray(0, cap)
}

/**
 * The first `max` bytes as text, cut back to a character boundary so a
 * multi-byte character straddling the cut is dropped rather than half-kept,
 * and decoded with replacement so an invalid body still stores something.
 */
export function truncateUtf8(bytes: Uint8Array, max: number): string {
  let end = Math.min(max, bytes.length)
  // The first excluded byte being a continuation byte means the cut is
  // inside a sequence: step back to that sequence's lead and drop it whole.
  if (end < bytes.length && (bytes[end] & 0xc0) === 0x80) {
    while (end > 0 && (bytes[end] & 0xc0) === 0x80) end--
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes.subarray(0, end))
}
