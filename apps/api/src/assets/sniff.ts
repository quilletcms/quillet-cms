import { fileTypeFromBuffer } from 'file-type'
import { open } from 'node:fs/promises'

/** What `file-type` reads to decide; the rest of the file is never consulted. */
const SNIFF_BYTES = 4100
/** How much of a would-be SVG the opener check reads. */
const SVG_HEAD_BYTES = 64 * 1024

/** `file-type` labels an XML prolog as XML; an SVG behind one is still an SVG. */
const XML_TYPES = new Set(['application/xml', 'text/xml'])

async function head(path: string, bytes: number): Promise<Buffer> {
  const handle = await open(path, 'r')
  try {
    const buffer = Buffer.alloc(bytes)
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
    return buffer.subarray(0, bytesRead)
  } finally {
    await handle.close()
  }
}

/**
 * Whether decoded text opens with an `<svg` element, after any BOM, XML
 * declaration, comments and DOCTYPE — the only signature an SVG has.
 */
export function looksLikeSvg(text: string): boolean {
  const body = text.replace(/^\uFEFF/, '')
  return /^\s*(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!DOCTYPE[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>/]/i.test(
    body,
  )
}

/**
 * What the bytes are, or `null` when nothing recognises them (§5.2). The
 * declared `Content-Type` and the filename's extension are never consulted.
 */
export async function sniffMime(path: string): Promise<string | null> {
  const found = await fileTypeFromBuffer(await head(path, SNIFF_BYTES))
  if (found && !XML_TYPES.has(found.mime)) return found.mime
  const text = (await head(path, SVG_HEAD_BYTES)).toString('utf8')
  return looksLikeSvg(text) ? 'image/svg+xml' : null
}
