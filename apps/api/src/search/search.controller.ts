import { Controller, HttpCode, Post, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException } from '../common/errors/field-error'
import { DeliveryCacheService } from '../delivery/delivery-cache.service'
import { EnvironmentParamGuard, environmentOf } from '../documents/environment-param'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard, projectOf } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { searchEnabled } from '../projects/search-setting'
import { COULD_NOT_REBUILD, TURN_SEARCH_ON } from './inputs'
import { SearchIndexService } from './search-index.service'
import { SearchReindexRateLimitGuard } from './search-rate-limit.guard'
import type { SearchReindexView } from './views'

/**
 * The repair (§5.5, §5.7).
 *
 * The search index has **no TTL and does not heal itself**: a crash between a
 * commit and the index write leaves a page out of the index, or leaves a
 * withdrawn page in it, until somebody rebuilds. That is the whole reason this
 * route exists as a route with a button on it.
 *
 * Synchronous: the API's only background machinery is the webhook outbox
 * worker, and a job runner is a slice of its own. The work is one bulk write
 * per hundred documents, and the rate limit is what bounds the cost.
 *
 * Under `envs/:env` rather than `environments/:env` because it is a content
 * gesture rather than a setting — the same prefix documents, publishing and
 * sync are addressed by.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard, SearchReindexRateLimitGuard)
@ApiResource('search')
export class SearchController {
  constructor(
    private readonly index: SearchIndexService,
    private readonly cache: DeliveryCacheService,
  ) {}

  @Post('search/reindex')
  @HttpCode(200)
  @RequireRole('owner')
  @ApiRoute({
    id: 'search.reindex',
    summary: 'Rebuild the search index for an environment',
    description:
      'Walks every published document in the environment, writes the entries it should ' +
      'have, and deletes every entry the pass did not write. **Idempotent**: running it ' +
      'twice writes the same rows and answers the same counts. ' +
      'It is the repair for the one thing the index cannot fix by itself — a crash ' +
      'between a publish and the index write leaves a page out, or leaves a withdrawn ' +
      'page in, and there is no TTL behind it. ' +
      'Owners only, and **five an hour per environment** rather than per credential: the ' +
      'cost belongs to the environment, so two owners cannot buy ten passes between ' +
      'them. With `settings.search.enabled` false this answers 422 — rebuilding an index ' +
      'that is about to be dropped is not a thing to let somebody wait for.',
    auth: [SESSION_AUTH],
    params: ['project', 'env'],
    status: 200,
    response: view('SearchReindexView'),
    responseDescription:
      'How many documents were considered — distinct keys, not translations — and how many ' +
      'entries the index now holds.',
    errors: ['forbidden', 'notFound', 'validation', 'rateLimited', 'unavailable'],
  })
  async reindex(@Req() req: Request): Promise<SearchReindexView> {
    const project = projectOf(req)
    const environment = environmentOf(req)
    if (!searchEnabled(project)) {
      throw new FieldValidationException({ _form: TURN_SEARCH_ON }, COULD_NOT_REBUILD)
    }

    const counts = await this.index.reindexEnvironment(
      project._id.toString(),
      environment._id.toString(),
    )
    // The same bump every handler of the listener performs, and for the same
    // reason: a search cached from the index as it was is retired along with
    // the rebuild that moved it.
    await this.cache.bumpGeneration(environment._id.toString())
    return counts
  }
}
