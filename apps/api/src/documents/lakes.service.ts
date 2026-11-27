import { Injectable, NotFoundException } from '@nestjs/common'
import type { Types } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { excerptOf } from '../schemas/preview'
import type { ContentContext } from './context'
import type { DocumentType } from './folder-settings'
import { NO_SUCH_DOCUMENT } from './inputs'
import { isValidLakeName, lakeKeyOf } from './lake-key'
import { BAD_LAKE_NAME, readLakeFields } from './lake-rules'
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
 * has to say is what a site reading the lake would get. A fixed four queries
 * whatever the field count — the lake's row, its two versions, every copy's
 * rows, and their versions — through the same batched readers the
 * translations view uses, so a lake of a thousand fields is not a thousand
 * reads.
 */
@Injectable()
export class LakesService {
  constructor(private readonly translations: TranslationsService) {}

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
    const versions = await this.translations.versionsFor(rows)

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
      fields: entries.map(({ name: field, key, usable }): LakeFieldView => {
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
