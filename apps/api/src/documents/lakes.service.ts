import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model, Types } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { excerptOf } from '../schemas/preview'
import type { SchemaMode } from '../schemas/schemas.service'
import type { LakeTypeInput } from '../schemas/types.generator'
import type { ContentContext } from './context'
import type { DocumentType } from './folder-settings'
import { NO_SUCH_DOCUMENT } from './inputs'
import { ABOVE_EVERY_KEY } from './key.util'
import { LAKES_PREFIX, isValidLakeName, lakeKeyOf, lakeNameOf } from './lake-key'
import { BAD_LAKE_NAME, readLakeFields } from './lake-rules'
import { Document, type DocumentDocument } from './schemas/document.schema'
import { TranslationsService, type TranslationRow, type Versions } from './translations.service'
import type { LakeFieldLocale, LakeFieldsView, LakeFieldView } from './views'

/** The heading on every 422 the fields route raises. */
export const COULD_NOT_READ_LAKE = 'Could not read the data lake.'

/**
 * What the dashboard's lake page is drawn from (§7): the lake's current
 * version, and for every field the copy it points at in every project locale.
 *
 * The lake is the draft head because that is what the editor is looking at;
 * each locale's state and preview are published-side, because what the page
 * has to say is what a site reading the lake would get. At most four queries
 * whatever the field count — the lake's row, its two versions, every copy's
 * rows, and the published versions of the ones it previews — through the
 * same batched readers the translations view uses, so a lake of ten thousand
 * fields is not ten thousand reads.
 */
@Injectable()
export class LakesService {
  constructor(
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    private readonly translations: TranslationsService,
  ) {}

  /**
   * Every lake of the environment as the type generator wants it (§7), and the
   * string the types file's `ETag` takes from them.
   *
   * `published` is what delivery serves: the lakes with a published version,
   * from that version. `current` is every live lake's head, for `draft=1`. A
   * field's copy is read on its draft side either way — the type of a key, and
   * the component bound to it, are facts about the key rather than about one
   * version of it — and a field whose key no live row holds is typed `null`.
   *
   * The fingerprint names every input the file is generated from, in the order
   * it is generated in, so a lake published again and a copy that comes into
   * being, changes type or changes binding each move the tag. A fixed handful
   * of queries whatever the lake and field count, through the batched readers
   * the fields route uses.
   */
  async typeInputs(
    ctx: ContentContext,
    mode: SchemaMode,
  ): Promise<{ lakes: LakeTypeInput[]; fingerprint: string }> {
    const defaultLocale = ctx.project.defaultLocale
    const rows = await this.documents
      .find({
        projectId: ctx.project._id,
        envId: ctx.environment._id,
        // A lake lives in the default locale only; a row anywhere else was
        // written past the rules and is not the lake.
        locale: defaultLocale,
        deletedAt: null,
        key: { $gte: LAKES_PREFIX, $lt: LAKES_PREFIX + ABOVE_EVERY_KEY },
      })
      .select({ key: 1, locale: 1, type: 1, currentVersionId: 1, publishedVersionId: 1 })
      .lean<TranslationRow[]>()
      .exec()

    // UTF-16 order, the generator's own, so the fingerprint is taken in the
    // order the file is written in.
    const lakeRows = rows.flatMap((row) => {
      const name = lakeNameOf(row.key)
      const versionId = mode === 'published' ? row.publishedVersionId : row.currentVersionId
      return name !== null && versionId ? [{ row, name, versionId }] : []
    })
    lakeRows.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))

    const lakeVersions = await this.translations.versionsFor(lakeRows.map(({ row }) => row))
    const bodies = lakeRows.map(({ name, versionId }) => ({
      name,
      versionId,
      // Tolerant of what is stored, as every reader of a lake is.
      entries: readLakeFields(lakeVersions.contentOf(versionId)),
    }))

    const keys = [
      ...new Set(
        bodies.flatMap(({ entries }) =>
          entries.filter((entry) => entry.usable).map((entry) => entry.key),
        ),
      ),
    ]
    const copies = await this.translations.rowsFor(ctx, keys)
    // The locales of a key share a type; the default locale's row is the one
    // an editor named, so it answers first.
    const typeOf = new Map<string, DocumentType>()
    for (const row of copies) {
      if (row.locale === defaultLocale || !typeOf.has(row.key)) {
        typeOf.set(row.key, row.type as DocumentType)
      }
    }
    const held = [...typeOf.keys()]
    const { effectiveSchema } = await this.translations.schemasForKeys(
      ctx,
      held,
      copies,
      await this.translations.basesFor(ctx, held),
    )

    let fingerprint = ''
    const lakes = bodies.map(({ name, versionId, entries }): LakeTypeInput => {
      fingerprint += `\nlake:${name}:${String(versionId)}`
      const fields = entries.map(({ path: field, key, usable }) => {
        const type = usable ? (typeOf.get(key) ?? null) : null
        const schema = type === null ? null : (effectiveSchema.get(key) ?? null)
        fingerprint += `\n${field}=${key}:${type ?? '-'}:${schema ?? '-'}`
        return { name: field, type, schema }
      })
      return { name, fields }
    })
    return { lakes, fingerprint }
  }

  async fields(ctx: ContentContext, name: string): Promise<LakeFieldsView> {
    if (!isValidLakeName(name)) {
      throw new FieldValidationException({ name: BAD_LAKE_NAME }, COULD_NOT_READ_LAKE)
    }
    const defaultLocale = ctx.project.defaultLocale

    // A lake lives in the default locale only; a row anywhere else was written
    // past the rules and is not the lake.
    const lake = (await this.translations.rowsFor(ctx, [lakeKeyOf(name)])).find(
      (row) => row.locale === defaultLocale,
    )
    if (!lake) throw new NotFoundException(NO_SUCH_DOCUMENT)
    const lakeVersions = await this.translations.versionsFor([lake])
    const version = lakeVersions.numberOf(lake.currentVersionId)
    // A live row always has a head; a row without one has nothing to describe.
    if (version === null) throw new NotFoundException(NO_SUCH_DOCUMENT)

    // Tolerant of what is stored: a malformed entry is dropped, and a key a
    // lake cannot hold is reported as a copy that does not exist rather than
    // looked up.
    const entries = readLakeFields(lakeVersions.contentOf(lake.currentVersionId))
    const rows = await this.translations.rowsFor(
      ctx,
      entries.filter((entry) => entry.usable).map((entry) => entry.key),
    )
    // Only what a preview is cut from: the published side of a text or md
    // copy. A json copy is never previewed and a draft is never shown, and a
    // lake of ten thousand large json copies would otherwise load every one of
    // them twice for nothing. The states are decided from the rows alone.
    const versions = await this.translations.publishedVersionsFor(
      rows.filter((row) => row.type === 'text' || row.type === 'md'),
    )

    const byKey = new Map<string, Map<string, TranslationRow>>()
    for (const row of rows) {
      const locales = byKey.get(row.key) ?? new Map<string, TranslationRow>()
      locales.set(row.locale, row)
      byKey.set(row.key, locales)
    }

    return {
      name,
      version,
      publishedVersion: lakeVersions.numberOf(lake.publishedVersionId),
      fields: entries.map(({ path: field, key, usable }): LakeFieldView => {
        const byLocale = (usable ? byKey.get(key) : undefined) ?? new Map<string, TranslationRow>()
        // The locales of a key share a type; the default locale's row is the
        // one an editor named, so its title wins.
        const first = byLocale.get(defaultLocale) ?? [...byLocale.values()][0]
        if (first === undefined) {
          return { name: field, key, exists: false, type: null, title: null, locales: {} }
        }
        const type = first.type as DocumentType
        return {
          name: field,
          key,
          exists: true,
          type,
          title: first.title ?? null,
          locales: Object.fromEntries(
            ctx.project.locales.map((locale) => [
              locale,
              localeOf(locale, defaultLocale, byLocale, versions, type),
            ]),
          ),
        }
      }),
    }
  }
}

/**
 * One locale's state, and the excerpt of what delivery would serve there.
 *
 * The four states in order of precedence: this locale's own published version;
 * a row with none, which delivery answers from the default locale's published
 * version if there is one; no row at all, which delivery fills from the default
 * locale's published version; and nothing for delivery to answer with.
 */
function localeOf(
  locale: string,
  defaultLocale: string,
  byLocale: Map<string, TranslationRow>,
  versions: Versions,
  type: DocumentType,
): LakeFieldLocale {
  const row = byLocale.get(locale)
  const fallback = byLocale.get(defaultLocale)?.publishedVersionId ?? null

  const withPreview = (
    state: LakeFieldLocale['state'],
    served: Types.ObjectId | null,
  ): LakeFieldLocale => {
    // A json copy is an object, not a label; and a version served as anything
    // but a string has no excerpt to give.
    const body = type === 'json' || served === null ? undefined : versions.contentOf(served)
    const preview = typeof body === 'string' ? excerptOf(body) : null
    return preview === null ? { state } : { state, preview }
  }

  if (row?.publishedVersionId) return withPreview('published', row.publishedVersionId)
  if (row) return withPreview('draft', fallback)
  if (locale !== defaultLocale && fallback !== null) return withPreview('inherited', fallback)
  return { state: 'missing' }
}
