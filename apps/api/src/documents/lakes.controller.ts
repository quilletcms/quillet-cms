import { Controller, Get, Param, Req, UseGuards } from '@nestjs/common'
import type { Request } from 'express'
import { ActorGuard } from '../auth/guards/actor.guard'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { view } from '../openapi/components'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { contextOf } from './context'
import { EnvironmentParamGuard } from './environment-param'
import { LakesService } from './lakes.service'
import type { LakeFieldsView } from './views'

/**
 * The one lake-specific management read (§7).
 *
 * A lake is otherwise an ordinary document — created, read, saved, published
 * and deleted through the document routes under `_lakes/<name>` — and this
 * exists only because the lake page cannot afford a request per field. Its own
 * controller rather than a route on `DocumentsController`, which is already
 * the size of the document grammar; the guards, scopes and resource are the
 * same, so it reads the same to a caller.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('documents')
export class LakesController {
  constructor(private readonly lakes: LakesService) {}

  @Get('lakes/:name/fields')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'documents.lakeFields',
    connectedApp: true,
    summary: 'Read the fields of a data lake, and each copy’s state in every locale',
    description:
      'The fields of the data lake `_lakes/{name}` as its **current** version holds them — ' +
      'the draft head, what an editor is looking at — in the order the lake stores them ' +
      '(a one-segment path that is a plain whole number from `0` to `4294967294` without ' +
      'leading zeros, such as `404`, comes first, in ascending order; order carries no ' +
      'meaning), ' +
      'each with the copy it points at in every project locale. A field’s `name` is its ' +
      'path: 1 to 8 segments of letters, numbers, `-` and `_`, joined by `.`, at most 256 ' +
      'characters, and no segment is `__proto__` — such as `errors.card-declined`. A path ' +
      'is a copy or a group of other paths, never both. A 1.4.0 field name is a ' +
      'one-segment path. The states describe what ' +
      'delivery would serve. `published`: the locale has its own published version of the ' +
      'copy. `draft`: the locale has a row with no published version, so delivery falls ' +
      'back to the default locale or, when that has nothing published either, answers ' +
      'null. `inherited`: the locale has no row, and delivery answers the default locale’s ' +
      'published version. `missing`: the locale has no row and the default locale has ' +
      'nothing published, so delivery answers null. `preview` is the string delivery would ' +
      'serve there, trimmed and cut to 120 characters; it is absent for a json copy and ' +
      'wherever delivery would answer null. A copy with no live row in any locale, ' +
      'or a key a lake cannot hold, is `exists: false` with no locales. Answered from a ' +
      'fixed number of queries however many fields the lake has. 404 when the lake has no ' +
      'document; 422 on `name` for a name no lake could have.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env', 'lake'],
    status: 200,
    response: view('LakeFieldsView'),
    responseDescription: 'The lake’s current version and its fields.',
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async fields(@Req() req: Request, @Param('name') name: string): Promise<LakeFieldsView> {
    return this.lakes.fields(contextOf(req), name)
  }
}
