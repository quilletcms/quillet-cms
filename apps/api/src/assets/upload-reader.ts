import busboy from 'busboy'
import type { Request } from 'express'
import { createHash, randomBytes } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

export type UploadFile = {
  path: string
  size: number
  sha256: string
  filename: string | undefined
}

export type UploadRead =
  | { kind: 'file'; file: UploadFile; alt: string | undefined }
  | { kind: 'no-file'; alt: string | undefined }
  | { kind: 'too-large' }
  | { kind: 'extra-file' }
  /** The body says it is multipart and is not one busboy can parse. */
  | { kind: 'malformed' }

/**
 * The one file part of a multipart upload, spooled to `os.tmpdir()` while its
 * sha256 is computed (§5.2). busboy rather than an interceptor so the cap
 * trips *while* the bytes arrive: the moment `fileSize` is hit the part is
 * discarded, and the rest of the body is drained so the 413 can be written on
 * an intact connection. The caller removes the temp file when it is done.
 */
export function readUpload(req: Request, maxBytes: number): Promise<UploadRead> {
  return new Promise((resolve, reject) => {
    /**
     * Whether this read has an owner yet.
     *
     * busboy emits `error` and then `close` for a body that ends early, and the
     * error handler's recovery — drain, wait for the spool, remove the temp
     * file — is asynchronous. Without a claim the close handler runs meanwhile
     * and its `.catch(reject)` settles on the very pipeline rejection the error
     * handler was recovering from, so the caller sees a 500 where §5.2 step 2
     * words a 422. The first of the two to call this owns the outcome; the
     * other returns and leaves it alone.
     */
    let settled = false
    const claim = (): boolean => {
      if (settled) return false
      settled = true
      return true
    }

    let parser: busboy.Busboy
    try {
      parser = busboy({
        headers: req.headers,
        limits: { fileSize: maxBytes, fields: 8, fieldSize: 4096 },
      })
    } catch {
      // Not multipart at all: the same answer as a multipart with no file part.
      claim()
      resolve({ kind: 'no-file', alt: undefined })
      req.resume()
      return
    }

    let alt: string | undefined
    let file: UploadFile | null = null
    /**
     * Whether a part named `file` has already been claimed.
     *
     * Separate from `file`, which is only set once its spool finishes: the
     * second part arrives while the first is still being written, so a check
     * on `file` alone would see `null` and take both.
     */
    let taken = false
    let outcome: 'too-large' | 'extra-file' | null = null
    const temps: string[] = []
    let writes: Promise<void> = Promise.resolve()

    parser.on('field', (name, value) => {
      if (name === 'alt') alt = value
    })
    parser.on('file', (name, stream, info) => {
      if (name !== 'file' || taken || outcome !== null) {
        if (name === 'file' && outcome === null) outcome = 'extra-file'
        stream.resume()
        return
      }
      taken = true
      const path = join(tmpdir(), `quillet-upload-${randomBytes(8).toString('hex')}`)
      temps.push(path)
      const hash = createHash('sha256')
      let size = 0
      stream.on('data', (chunk: Buffer) => {
        hash.update(chunk)
        size += chunk.length
      })
      stream.on('limit', () => {
        outcome = 'too-large'
      })
      // Attached here rather than inside a `.then`, and this is not a style
      // choice: the `data` listener above resumes the part, whose flow starts
      // on the next tick, while a promise callback runs a microtask *later* —
      // so a deferred `pipeline` binds its writable after the opening chunks
      // have already been emitted, and spools a file missing its own signature.
      writes = pipeline(stream, createWriteStream(path)).then(() => {
        if (outcome === null) {
          file = { path, size, sha256: hash.digest('hex'), filename: info.filename }
        }
      })
    })
    // A body this parser cannot read is the caller's mistake, not ours — a
    // control character in a part's filename is enough to produce one — so it
    // resolves to an outcome the controller refuses with a sentence, rather
    // than rejecting into a 500 that says nothing anybody can act on.
    parser.on('error', () => {
      // Claimed before the recovery below runs, because `close` follows
      // `error` immediately and the pipeline this recovers from is already
      // rejecting.
      if (!claim()) return
      req.unpipe(parser)
      req.resume()
      void writes
        .catch(() => undefined)
        .then(() => Promise.all(temps.map((t) => rm(t, { force: true }))))
        .then(() => {
          resolve({ kind: 'malformed' })
        })
        .catch(reject)
    })
    parser.on('close', () => {
      if (!claim()) return
      void writes
        .then(async () => {
          if (outcome !== null) {
            await Promise.all(temps.map((t) => rm(t, { force: true })))
            resolve({ kind: outcome })
          } else if (file === null) {
            resolve({ kind: 'no-file', alt })
          } else {
            resolve({ kind: 'file', file, alt })
          }
        })
        .catch(reject)
    })
    req.pipe(parser)
  })
}
