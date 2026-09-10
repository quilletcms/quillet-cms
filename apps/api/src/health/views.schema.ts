import { z } from 'zod'

/** What `GET /healthz` answers. It touches nothing, so it can only say `ok`. */
export const livenessSchema = z
  .strictObject({ status: z.literal('ok') })
  .meta({ description: 'The process is up and serving.' })

/** What `GET /readyz` answers, at 200 and at 503 alike. */
export const readinessSchema = z
  .strictObject({
    status: z.enum(['ok', 'degraded']),
    mongo: z.enum(['up', 'down']),
    redis: z.enum(['up', 'down']),
  })
  .meta({
    description:
      'Whether every dependency is reachable. `degraded` arrives with a 503, so a ' +
      'load balancer stops sending traffic without the pod being restarted.',
  })
