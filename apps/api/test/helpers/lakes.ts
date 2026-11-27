import type { INestApplication } from '@nestjs/common'
import { EnvironmentsService } from '../../src/environments/environments.service'
import {
  basicAuth,
  createKey,
  createProject,
  delivery,
  docs,
  type DeliveryClient,
  type DocumentsClient,
} from './factory'

/**
 * The data-lake fixture the delivery and management suites share.
 *
 * One builder rather than a copy in each suite, so both read the same lake: a
 * suite that adds to it (a draft, a longer copy) does so in its own project on
 * top of what this leaves, and never by changing what this writes — the
 * delivery suite's assertions are about exactly this state.
 */

/** The design's own lake (§6.2). */
export const CHECKOUT_ERRORS = {
  done: { $ref: 'common/done' },
  cardDeclined: { $ref: 'errors/card-declined' },
  expired: { $ref: 'errors/expired' },
}

/** Two fields filled from one json copy. */
export const LANDING = { hero: { $ref: 'copy/hero' }, again: { $ref: 'copy/hero' } }

/** One project holding the fixture lakes, and the clients a suite reads it through. */
export type LakeFixture = {
  slug: string
  projectId: string
  envId: string
  api: DocumentsClient
  /** A delivery key with `content:read` and nothing else. */
  d: DeliveryClient
}

/**
 * A project in en-US, uk-UA and de-DE with `checkout-errors` and `landing`
 * published, the copies they hold, and a delivery key. `errors/expired` is
 * never written.
 */
export async function seedLakeProject(
  app: INestApplication,
  cookie: string[],
): Promise<LakeFixture> {
  const project = await createProject(app, cookie, {
    defaultLocale: 'en-US',
    locales: ['en-US', 'uk-UA', 'de-DE'],
  })
  const envId = (await app.get(EnvironmentsService).byKey(project.id, 'prod'))._id.toString()
  const api = docs(app, cookie, project.slug, 'prod')

  await api.put('common/done', 'en-US', { type: 'text', content: 'Done' }).expect(200)
  await api.put('common/done', 'uk-UA', { type: 'text', content: 'Готово' }).expect(200)
  await api
    .put('errors/card-declined', 'en-US', { type: 'text', content: 'Card declined' })
    .expect(200)
  await api
    .put('copy/hero', 'en-US', { type: 'json', content: { title: 'Hello', sub: 'Small' } })
    .expect(200)
  await api.put('copy/hero', 'uk-UA', { type: 'json', content: { title: 'Привіт' } }).expect(200)
  await api
    .put('_lakes/checkout-errors', 'en-US', { type: 'json', content: CHECKOUT_ERRORS })
    .expect(200)
  await api.put('_lakes/landing', 'en-US', { type: 'json', content: LANDING }).expect(200)
  await api
    .publish([
      { key: 'common/done', locale: 'en-US' },
      { key: 'common/done', locale: 'uk-UA' },
      { key: 'errors/card-declined', locale: 'en-US' },
      { key: 'copy/hero', locale: 'en-US' },
      { key: 'copy/hero', locale: 'uk-UA' },
      { key: '_lakes/checkout-errors', locale: 'en-US' },
      { key: '_lakes/landing', locale: 'en-US' },
    ])
    .expect(200)

  const key = await createKey(app, cookie, project.slug, {
    kind: 'delivery',
    scopes: ['content:read'],
    env: 'prod',
  })
  const d = delivery(app, project.slug, 'prod', basicAuth(key.keyId, key.secret))
  return { slug: project.slug, projectId: project.id, envId, api, d }
}
