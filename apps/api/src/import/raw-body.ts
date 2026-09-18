import type { Request } from 'express'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

/** A body spooled to disk, with everything the caller has to check about it. */
export type RawBody = {
  path: string
  size: number
  sha256: string
}

export type RawRead =
  | { kind: 'body'; body: RawBody }
  /** No `Content-Length`, or one that is not a number. */
  | { kind: 'no-length' }
  /** Declared or actual size over the cap. */
  | { kind: 'too-large' }

/** How much more is read after a refusal, so the answer lands on a live socket. */
const DRAIN_ALLOWANCE = 4 * 1024 * 1024

/**
 * The whole request body as bytes, spooled to `os.tmpdir()` while its sha256 is
 * computed.
 *
 * Raw rather than multipart, which is the one difference from
 * `readUpload`: a restore uploads one known file per request against an index
 * that already says what it should be, so there is nothing for an envelope to
 * carry — no filename to sniff a name out of, no `alt`, no visibility. That
 * makes `Content-Length` usable as a *precondition* rather than a hint: a
 * client that declares a size over the cap is refused before a byte is read,
 * and one that declares none is refused outright, because a chunked body is
 * exactly the shape this route has no way to bound in advance.
 *
 * The cap still trips while the bytes arrive, because a declared length is a
 * claim: the socket is counted and the rest of the body drained so the 413 can
 * be written on an intact connection, exactly as the upload reader does.
 *
 * The caller removes the temp file when it is done, whatever happened.
 */
export function readRawBody(req: Request, maxBytes: number): Promise<RawRead> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length'])
    if (!Number.isFinite(declared)) {
      req.resume()
      resolve({ kind: 'no-length' })
      return
    }
    if (declared > maxBytes) {
      req.resume()
      resolve({ kind: 'too-large' })
      return
    }

    const path = join(tmpdir(), `quillet-import-${randomBytes(8).toString('hex')}`)
    const hash = createHash('sha256')
    let size = 0
    let refused = false

    req.on('data', (chunk: Buffer) => {
      hash.update(chunk)
      size += chunk.length
      if (size > maxBytes) refused = true
      if (size > maxBytes + DRAIN_ALLOWANCE) req.destroy()
    })

    void pipeline(req, createWriteStream(path))
      .then(() => {
        if (refused) {
          void rm(path, { force: true }).then(() => resolve({ kind: 'too-large' }))
          return
        }
        resolve({ kind: 'body', body: { path, size, sha256: hash.digest('hex') } })
      })
      .catch((err: unknown) => {
        void rm(path, { force: true }).then(
          () => reject(err instanceof Error ? err : new Error(String(err))),
          () => reject(err instanceof Error ? err : new Error(String(err))),
        )
      })
  })
}
