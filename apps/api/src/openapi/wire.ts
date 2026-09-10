import { z } from 'zod'

/**
 * A `Date` as it actually reaches a client.
 *
 * The view types hold `Date` objects, but nothing on the wire does: by the time
 * a response is serialised every one of them has been through `Date.toJSON()`
 * and is an ISO 8601 instant in UTC. The response schemas describe the wire,
 * not the process — which is what makes them checkable against a real response.
 */
export const isoDateTime = z.iso.datetime().meta({ example: '2026-01-31T12:00:00.000Z' })

/** The same, for a field that is absent until something has happened. */
export const nullableIsoDateTime = isoDateTime.nullable()

/**
 * A document's body: whatever the type says it is.
 *
 * `json` documents hold an object or an array, `md` and `text` hold a string.
 * That relationship is checked against the document's `type` in the service, so
 * there is nothing here for a schema to narrow.
 */
export const content = z.unknown()
