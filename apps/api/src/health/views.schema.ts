import { z } from 'zod'

/**
 * What `GET /healthz` answers.
 *
 * It touches nothing and never fails while the process is running — a shutdown
 * included, because a failed liveness probe means "restart this container" —
 * so it can only say `ok`.
 */
export const livenessSchema = z
  .strictObject({ status: z.literal('ok') })
  .meta({ description: 'The process is up and serving.' })

/** What `GET /readyz` answers, at 200 and at 503 alike. */
export const readinessSchema = z
  .strictObject({
    status: z.enum(['ok', 'degraded', 'shutting_down']),
    mongo: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  })
  .meta({
    description:
      'Whether this instance should be sent traffic. `degraded` means a dependency ' +
      'is unreachable and `shutting_down` means a termination signal has arrived; ' +
      'both arrive with a 503, so a load balancer stops routing here without the ' +
      'pod being restarted.',
  })
