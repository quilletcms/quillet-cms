import { Controller, Get, Query, Req, Res, UseGuards } from '@nestjs/common'
import { createHash } from 'node:crypto'
import type { Request, Response } from 'express'
import { z } from 'zod'
import { ActorGuard } from '../auth/guards/actor.guard'
import { FieldValidationException, zodToFields } from '../common/errors/field-error'
import { ifNoneMatches } from '../common/http/if-none-match'
import { contextOf, type ContentContext } from '../documents/context'
import { EnvironmentParamGuard } from '../documents/environment-param'
import { LakesService } from '../documents/lakes.service'
import { ApiResource, ApiRoute } from '../openapi/api-route.decorator'
import { KEY_AUTH, SESSION_AUTH } from '../openapi/security'
import { ProjectRoleGuard } from '../projects/guards/project-role.guard'
import { RequireRole } from '../projects/guards/require-role.decorator'
import { RequireScope } from '../projects/guards/require-scope.decorator'
import { cannotGenerateType } from './schema-key'
import type { SchemaMode } from './schemas.service'
import { SchemasService } from './schemas.service'
import {
  generateTypes,
  TypeGenerationError,
  TYPES_FORMAT_VERSION,
  type LakeTypeInput,
  type SchemaBody,
} from './types.generator'

/** The heading on a 422 from this route. */
export const COULD_NOT_GENERATE = 'Could not generate the types.'

/**
 * What the generated file is: source text, and nobody's cache's business.
 *
 * The document names the media type without the charset — a parameter in the
 * key is legal and is also the kind of thing a client generator matches
 * literally — while the answer itself spells it out, because a `.d.ts` full of
 * an author's prose is only UTF-8 if it says so.
 */
const TEXT = 'text/plain'
const TEXT_UTF8 = `${TEXT}; charset=utf-8`

/**
 * The cache headers this route sets, on the 200 and on the 304 alike.
 *
 * One constant for both, because the answer is one answer: a conditional
 * request that is told nothing has changed still has to be told how long that
 * holds and which ETag to send next time.
 */
const TYPES_CACHE_HEADERS = {
  ETag: {
    description: 'Weak, and over the schema and lake versions the file was generated from.',
    schema: { type: 'string' as const },
  },
  'Cache-Control': {
    description: '`no-store`, always: the management API serves drafts.',
    schema: { type: 'string' as const },
  },
}

const typesQuerySchema = z.object({
  draft: z
    .enum(['1'], 'Ask for the drafts with draft=1, or leave it out.')
    .optional()
    .meta({
      description:
        'Generate from the schemas as they are being edited rather than from what is ' +
        'published. Left out, the file describes exactly what delivery is serving.',
    }),
})

/**
 * The types an environment's schemas generate, as one TypeScript module.
 *
 * Declared by `DocumentsModule`, like `SchemasController`: the `Lakes` map is
 * read through `LakesService`, which lives there, and `SchemasModule` cannot
 * import `DocumentsModule` back — that import already runs the other way, and
 * the reverse would be a cycle only `forwardRef` resolves.
 *
 * `viewer` and `content:read`, like the rest of the management API: a schema is
 * content, the generated file says nothing a reader of the schemas could not
 * work out for themselves, and a delivery key — which is the public's — has no
 * business on this surface at all.
 */
@Controller('api/v1/projects/:project/envs/:env')
@UseGuards(ActorGuard, ProjectRoleGuard, EnvironmentParamGuard)
@ApiResource('schemas')
export class TypesController {
  constructor(
    private readonly schemas: SchemasService,
    private readonly lakes: LakesService,
  ) {}

  @Get('types')
  @RequireRole('viewer')
  @RequireScope('content:read')
  @ApiRoute({
    id: 'schemas.types',
    connectedApp: true,
    summary: 'Generate TypeScript types for every schema',
    description:
      'One `.d.ts` for the whole environment: an interface per schema, named after it ' +
      'in PascalCase, a `Ref<T>` for the reference properties, and a `Schemas` map from ' +
      'each schema’s name to its type. Every component is one named interface, and an ' +
      'embedded component is that interface by name. Each one leads with ' +
      "`_component?: '<name>'`, from the `const` the API compiles the schema with. A block " +
      'list naming two or more components requires that marker on every block, so that ' +
      'one is typed as an intersection per member — ' +
      "`((Hero & {_component: 'hero'}) | (Cta & {_component: 'cta'}))[]` — which a site " +
      'can `switch` on, rule a name out of, and have checked for a case it forgot. ' +
      '`richtext` and `code` ' +
      'fields are `string`, as are `date`, `date-time`, `uri` and `email`; an image, ' +
      'video or file field is `Asset`; a link field is the declared `Link`. `order`, ' +
      '`preview`, `singleton`, `translatable`, `language`, `default`, `minItems` and ' +
      '`maxItems` are annotations and rules this file ignores — a consumer that wants ' +
      'the defaults applied reads `quillet/schemas/*.json`, which is the one place they ' +
      'live. A singleton has no type of its own: the site reads `_singletons/settings` ' +
      'as `Settings`. A `Lakes` map follows `Schemas`: one property per data lake, an ' +
      'object type that follows the lake’s paths — a group is a nested object type, a ' +
      'segment that is not an identifier is quoted — each leaf `string | null` for a ' +
      'text or md copy, the bound ' +
      "`Schemas['<name>'] | null` for a json copy, `unknown | null` otherwise, and `null` " +
      'for a copy that does not exist. Published versions by default — what a build ' +
      'against delivery should be typed by — and the drafts with `draft=1`. The `ETag` ' +
      'is taken from the versions the file was generated from, so a client that already ' +
      'has the file spends a 304 to find out nothing has changed. Never stored: the ' +
      'answer follows the drafts, and there is no shared cache this belongs in.',
    auth: [SESSION_AUTH, KEY_AUTH],
    params: ['project', 'env'],
    query: typesQuerySchema,
    headers: [
      {
        name: 'If-None-Match',
        description: 'One or more ETags this client already holds, or `*`.',
      },
    ],
    status: 200,
    contentType: TEXT,
    response: { type: 'string' },
    responseDescription: 'A TypeScript module declaring a type for every schema.',
    responseHeaders: TYPES_CACHE_HEADERS,
    extraResponses: [
      {
        status: 304,
        description:
          'The copy the caller already holds is current. The `ETag` is the one to send ' +
          'back next time, and `Cache-Control` is the same `no-store` as on a 200 — a ' +
          '304 that dropped it would invite a cache to hold an answer that follows drafts.',
        headers: TYPES_CACHE_HEADERS,
      },
    ],
    errors: ['forbidden', 'notFound', 'validation'],
  })
  async types(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
    @Query() query: unknown,
  ): Promise<string | undefined> {
    const parsed = typesQuerySchema.safeParse(query)
    if (!parsed.success) {
      throw new FieldValidationException(zodToFields(parsed.error), COULD_NOT_GENERATE)
    }
    const mode: SchemaMode = parsed.data.draft === '1' ? 'current' : 'published'
    const ctx = contextOf(req)

    res.setHeader('Cache-Control', 'no-store')
    const { schemas, lakes, etag } = await this.read(ctx, mode)

    const header = req.headers['if-none-match']
    if (ifNoneMatches(typeof header === 'string' ? header : undefined, etag)) {
      res.setHeader('ETag', etag)
      res.status(304)
      return undefined
    }

    const output = await generateTypes(
      schemas,
      { project: ctx.project.slug, env: ctx.environment.key },
      lakes,
    ).catch((err: unknown) => {
      // §7's rule, on the one surface that generates rather than validates: a
      // schema the tool will not take is the schema author's problem, reported
      // on the schema, rather than a 500 for whoever asked for the file.
      if (err instanceof TypeGenerationError) {
        throw new FieldValidationException(
          { [err.schema]: cannotGenerateType(err.reason) },
          COULD_NOT_GENERATE,
        )
      }
      throw err
    })

    res.setHeader('ETag', etag)
    res.setHeader('Content-Type', TEXT_UTF8)
    return output
  }

  /**
   * Every schema and lake of the environment in the mode asked for, and the
   * tag for them.
   *
   * The tag is over `(name, versionId)` and the generator's
   * `TYPES_FORMAT_VERSION` rather than over the file, so it is settled before
   * the generator runs and a conditional request costs a couple of reads
   * instead of a compile. The mode goes into the hash as well: the
   * drafts and what is live are two different answers at one URL, and a client
   * holding one must never be told the other is what it has.
   *
   * A read per schema, because a name is all `namesIn` returns and a schema's
   * body lives in its version. Environments hold a handful of schemas, and this
   * route is asked once per build rather than once per page.
   */
  private async read(
    ctx: ContentContext,
    mode: SchemaMode,
  ): Promise<{ schemas: SchemaBody[]; lakes: LakeTypeInput[]; etag: string }> {
    // Sorted here as well as in the generator: this is the order the hash is
    // taken in, and a set iterates in insertion order — which is the order
    // Mongo happened to answer in.
    const names = [...(await this.schemas.namesIn(ctx))].sort()
    const fingerprint = createHash('sha256').update(mode)
    const schemas: SchemaBody[] = []

    for (const name of names) {
      const stored = await this.schemas.schemaOf(ctx, name, mode)
      // Nothing in this mode: a schema that only exists as a draft is not part
      // of the published file, and neither is its name.
      if (!stored) continue
      fingerprint.update(`\n${name}:${stored.versionId}`)
      schemas.push({ name, content: stored.content })
    }

    // After the schemas, and a fingerprint of its own: a lake's field type
    // follows its copy, which no schema version records.
    const lakes = await this.lakes.typeInputs(ctx, mode)
    fingerprint.update(lakes.fingerprint)
    // Always, and last: the text is a function of these inputs *and* of the
    // generator, so a tag over the inputs alone would answer a client holding
    // the file an older generator wrote 304 for ever.
    fingerprint.update(`\nformat:${TYPES_FORMAT_VERSION}`)

    return { schemas, lakes: lakes.lakes, etag: `W/"${fingerprint.digest('hex')}"` }
  }
}
