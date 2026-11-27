/**
 * Where the API the browser suite starts listens — and so where every
 * delivery read a test makes the way a website would is sent.
 *
 * :3000 unless `E2E_API_PORT` says otherwise, for a machine where 3000 is
 * already taken. One module, read by `playwright.config.ts` (which starts the
 * API on this port and points Vite's proxy at it) and by the specs (which read
 * `/d/v1` from it directly), so the two can never disagree about the address.
 */
export const API_PORT = process.env.E2E_API_PORT ?? '3000'

export const API_ORIGIN = `http://localhost:${API_PORT}`
