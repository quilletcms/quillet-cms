import { z } from 'zod'
import { ENTER_URL } from '../webhooks/egress-guard'

/** The heading on a 422 from the environment update (§5). */
export const COULD_NOT_SAVE_ENVIRONMENT = 'Could not save the environment.'

/**
 * The preview URL as a body carries it: a string to set, `null` to clear.
 *
 * Deliberately *not* checked here beyond its type. The address rule is
 * webhooks §7.2 — the scheme depends on `WEBHOOK_ALLOW_HTTP`, the host on a
 * DNS lookup — and a zod `.url()` in front of it would refuse things the real
 * rule accepts and accept things it refuses, with a different sentence either
 * way. `EnvironmentsService.checkPreviewUrl` asks the one function webhooks
 * asks, so the two surfaces cannot drift about what an address is.
 *
 * The error message is the webhook form's own `ENTER_URL`, because a body
 * sending a number to this field is the same mistake as a body sending an
 * empty string and gets the same sentence. `.nullable()` rather than a union
 * of a string and `null` for exactly that reason: zod answers a failed union
 * with its own `Invalid input`, whatever its members say, and the sentence is
 * the point.
 */
export const previewUrlInput = z.string(ENTER_URL).nullable()
