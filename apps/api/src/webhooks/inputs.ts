import { z } from 'zod'
import { isUlid } from '../common/ulid'
import { MAX_URL_LENGTH } from './egress-guard'
import { SUBSCRIBABLE_EVENTS } from './events'
import { DELIVERY_STATUSES } from './schemas/webhook-delivery.schema'
import { MAX_SUBSCRIPTIONS } from './schemas/webhook-subscription.schema'

export const COULD_NOT_SAVE_WEBHOOK = 'Could not save the webhook.'
export const COULD_NOT_LIST_DELIVERIES = 'Could not list the deliveries.'
export const COULD_NOT_SEND_TEST = 'Could not send the test event.'
export const COULD_NOT_REDELIVER = 'Could not redeliver.'
export const NO_SUCH_WEBHOOK = 'No such webhook.'
export const NO_SUCH_DELIVERY = 'No such delivery.'
export const TOO_MANY_WEBHOOKS = `A project may have at most ${MAX_SUBSCRIPTIONS} webhooks.`
export const TURN_ON_TO_TEST = 'Turn the webhook on to send a test event.'
export const TURN_ON_TO_REDELIVER = 'Turn the webhook on to redeliver.'
export const NO_SUCH_ENVIRONMENT = 'This project has no environment with that key.'
export const BAD_CURSOR = 'This cursor is not one the API issued.'
export const CHOOSE_AN_ENVIRONMENT =
  'Choose at least one environment, or leave the list out for all of them.'

/** Test events a minute per subscription (§7.3, §9.5). */
export const TEST_EVENTS_PER_MINUTE = 10

const MAX_DELIVERIES = 100
const DEFAULT_DELIVERIES = 50

const distinct = (values: string[]) => new Set(values).size === values.length

/**
 * `POST` and `PATCH` share one shape (§9.2). Strict, so an unknown field is
 * a 422 on that field rather than silently dropped. `active` has no default
 * here — `.partial()` must leave it absent on a `PATCH` — so the service
 * fills `true` on create.
 */
export const webhookBodySchema = z.strictObject({
  name: z
    .string('Enter a name.')
    .trim()
    .min(1, 'Enter a name.')
    .max(64, 'Use at most 64 characters.'),
  // The scheme, userinfo and address rules run in the service, where the
  // configuration and the resolver are; only the shape is checked here.
  url: z
    .string('Enter a URL.')
    .trim()
    .min(1, 'Enter a URL.')
    .max(MAX_URL_LENGTH, `Use at most ${MAX_URL_LENGTH} characters.`),
  events: z
    .array(
      z.enum(SUBSCRIBABLE_EVENTS, `Choose from: ${SUBSCRIBABLE_EVENTS.join(', ')}.`),
      'Choose at least one event.',
    )
    .min(1, 'Choose at least one event.')
    .refine(distinct, 'List each event only once.'),
  // The environments' keys, as they appear in URLs — never ids.
  envs: z
    .array(z.string('Enter an environment key.').trim().toLowerCase(), CHOOSE_AN_ENVIRONMENT)
    .min(1, CHOOSE_AN_ENVIRONMENT)
    .refine(distinct, 'List each environment only once.')
    .nullable()
    .optional(),
  active: z.boolean('Use true or false.').optional(),
})
export type WebhookBody = z.infer<typeof webhookBodySchema>

export const createWebhookSchema = webhookBodySchema
export const patchWebhookSchema = webhookBodySchema.partial()
export type WebhookPatch = z.infer<typeof patchWebhookSchema>

export const deliveriesQuerySchema = z.object({
  status: z
    .enum(DELIVERY_STATUSES, `Use one of: ${DELIVERY_STATUSES.join(', ')}.`)
    .optional()
    .meta({ description: 'One status to show. Absent shows every delivery.' }),
  limit: z
    .string()
    .optional()
    .transform((value) =>
      value === undefined || value === '' ? DEFAULT_DELIVERIES : Number(value),
    )
    .refine(
      (value) => Number.isInteger(value) && value >= 1 && value <= MAX_DELIVERIES,
      `Ask for between 1 and ${MAX_DELIVERIES} deliveries.`,
    )
    .meta({
      description: `How many deliveries to return: 1 to ${MAX_DELIVERIES}. Defaults to ${DEFAULT_DELIVERIES}.`,
    }),
  cursor: z.string().refine(isUlid, BAD_CURSOR).optional().meta({
    description: 'The last `id` of the previous page. Opaque: send back what you were given.',
  }),
})
export type DeliveriesQuery = z.infer<typeof deliveriesQuerySchema>
