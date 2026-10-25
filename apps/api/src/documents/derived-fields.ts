import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { ClientSession, Model } from 'mongoose'
import { assetIdsOf, collectAssetReferences } from '../assets/asset-references'
import { AssetUrls } from '../assets/asset-urls'
import { collectMarkdownAssetReferences, MARKDOWN_TYPES } from '../assets/markdown-asset-references'
import { previewOf } from '../schemas/preview'
import { linkRefsOf } from '../schemas/links'
import { collectReferences, refKeysOf } from '../schemas/references'
import { SCHEMAS_PREFIX } from '../schemas/schema-key'
import { newSchemaBatchCache, SchemasService } from '../schemas/schemas.service'
import { scopeOf, type ContentContext } from './context'
import { FoldersService } from './folders.service'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { effectiveSchemaOf, NO_KEY_BINDING } from './views'

/** One row whose five derived fields are about to be recomputed. */
export type DerivableRow = {
  key: string
  locale: string
  type: string
  /** The row's own `schema`, or `null`; the binding resolves the rest. */
  schemaName: string | null
  /** The body that becomes the row's **current** head. */
  currentBody: unknown
  /** The body that is **published**, or `null` when nothing is. */
  publishedBody: unknown | null
}

/**
 * The second reading of a body: `refs`, `publishedRefs`, `assets`, `preview`
 * and the binding stamp, for every row an environment has just gained.
 *
 * A service rather than a bare function only because the pass needs four
 * collaborators — the folder settings, the schema reader, the asset URL shapes
 * and the collection itself — and Nest is what hands them over; the method is
 * the function the two callers share, and nothing here holds state between
 * calls.
 *
 * Two callers, and the same five fields for the same reason: a restore and a
 * clone both write bodies without saving them, so nothing on either path has
 * derived `refs`, `publishedRefs`, `assets`, `preview` or `boundSchema` — and
 * `boundSchema` is not decoration. A row bound to nothing is stored raw and
 * delivered raw, which is the route a `<script>` takes to the public API (v1
 * §8.5). Recomputed rather than copied, which is the rule both callers follow:
 * a copy could put back a `refs[]` that disagrees with the body beside it, and
 * `refs[]` is what the delete guard and the cache invalidation both answer
 * from.
 */
@Injectable()
export class DerivedFieldsService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    private readonly folders: FoldersService,
    private readonly schemas: SchemasService,
    private readonly assetUrls: AssetUrls,
  ) {}

  /**
   * A second pass rather than part of the first, because every one of these is
   * resolved against the environment *as a whole*: a folder's `defaultSchema`
   * comes from an `_index` that may sort after the document it binds, a key's
   * binding comes from its default-locale row, and a preview field comes from a
   * component that has to be readable in the session. Deriving them as each row
   * landed would answer from a half-written environment.
   */
  async deriveDerivedFields(
    session: ClientSession,
    ctx: ContentContext,
    rows: DerivableRow[],
  ): Promise<void> {
    if (rows.length === 0) return
    const scope = scopeOf(ctx)
    const cache = newSchemaBatchCache()
    const settings = await this.folders.effectiveSettingsFor(
      ctx.project._id,
      ctx.environment._id,
      rows.map((row) => row.key),
      ctx.project.defaultLocale,
      'current',
      session,
    )

    // The binding of each *key*, taken from its default-locale row, because
    // that is where a binding is written down (`effectiveSchemaOf`): a
    // translation that names no schema of its own is bound by the row beside
    // it, and reading each row on its own would leave every translation
    // bound to nothing — stored sanitised and served raw, which is the
    // invariant §8.5 exists to hold.
    const keyBindings = new Map<string, { schemaName: string | null; boundSchema: string | null }>()
    for (const row of rows) {
      if (row.locale !== ctx.project.defaultLocale) continue
      keyBindings.set(row.key, {
        schemaName: row.schemaName,
        boundSchema: effectiveSchemaOf(
          {
            key: row.key,
            type: row.type,
            schemaName: row.schemaName,
            boundSchema: null,
          },
          settings.get(row.key)?.defaultSchema ?? null,
          NO_KEY_BINDING,
        ).effectiveSchema,
      })
    }

    for (const row of rows) {
      const effective =
        row.locale === ctx.project.defaultLocale
          ? (keyBindings.get(row.key)?.boundSchema ?? null)
          : effectiveSchemaOf(
              {
                key: row.key,
                type: row.type,
                schemaName: row.schemaName,
                boundSchema: null,
              },
              settings.get(row.key)?.defaultSchema ?? null,
              keyBindings.get(row.key) ?? NO_KEY_BINDING,
            ).effectiveSchema

      // A schema document holds rules rather than content: it derives nothing,
      // exactly as a save derives nothing for it. An md or text page has no
      // refs, links or preview either — but it does name assets, by URL, so
      // `assets` below is asked of every body that is not a schema (§6).
      const isSchema = row.key.startsWith(SCHEMAS_PREFIX)
      const derivable = row.type === 'json' && !isSchema
      const links =
        derivable && effective !== null
          ? await this.schemas.linkPaths(scope, effective, 'current', { session, cache })
          : []
      const refsOf = (body: unknown): string[] =>
        derivable ? refKeysOf([...collectReferences(body), ...linkRefsOf(body, links)]) : []

      await this.documents
        .updateOne(
          {
            projectId: ctx.project._id,
            envId: ctx.environment._id,
            key: row.key,
            locale: row.locale,
          },
          {
            $set: {
              refs: refsOf(row.currentBody),
              // What the *published* version points at, which is what a reader
              // is served: `refs` follows the draft, and the two are different
              // lists the moment a publish pointer is not at the head — which
              // is the case both callers exist to be able to produce.
              publishedRefs: row.publishedBody === null ? [] : refsOf(row.publishedBody),
              assets: isSchema ? [] : this.assetIdsIn(ctx.project, row.type, row.currentBody),
              preview:
                derivable && effective !== null
                  ? previewOf(
                      row.currentBody,
                      await this.schemas.previewFieldFor(scope, effective, 'current', {
                        session,
                        cache,
                      }),
                    )
                  : null,
              boundSchema: effective,
            },
          },
          // `timestamps: false`, because mongoose stamps `updatedAt` on an
          // update as well as on a save: these five fields are derived from a
          // body the caller already carried, so writing them is not an edit
          // and must not read as one. Without it every restored document would
          // come back with the moment of the restore as its last change, which
          // is precisely the loss that route exists to prevent.
          { timestamps: false },
        )
        .session(session)
        .exec()
    }
  }

  /**
   * The asset ids a body names, by whichever of the two spellings its type
   * uses: a Markdown or text body names an image by URL, a JSON body by
   * `{ "$asset" }` (R6).
   *
   * Derived here so a written-in page's images are protected the moment the
   * write lands, rather than the next time somebody saves it.
   */
  private assetIdsIn(
    project: { slug: string; previousSlugs: readonly string[] },
    type: string,
    body: unknown,
  ): string[] {
    return assetIdsOf(
      MARKDOWN_TYPES.has(type)
        ? collectMarkdownAssetReferences(
            body,
            this.assetUrls.matcherFor(project.slug, project.previousSlugs),
          )
        : collectAssetReferences(body),
    )
  }
}
