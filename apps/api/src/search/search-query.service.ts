import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import { Types, type Model } from 'mongoose'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import type { SearchQuery } from '../delivery/inputs'
import type { SearchHitView, SearchResultView } from '../delivery/views'
import { SEARCH_WINDOW } from './inputs'
import { languageFor } from './language'
import { mergeHits, type MergeCandidate } from './merge'
import { SearchEntry, type SearchEntryDocument } from './schemas/search-entry.schema'
import { snippet, terms } from './snippet'

/** The environment a search runs in, and the locale everything falls back to. */
export type SearchContext = {
  projectId: string
  envId: string
  defaultLocale: string
}

/** One entry as the ranking reads it: the stored fields plus Mongo's score. */
type ScoredEntry = MergeCandidate & {
  title: string
  heading: string
  text: string
  locale: string
}

/**
 * Reading the search index: the one query behind `GET …/search`.
 *
 * In `SearchCoreModule` beside the writer, so `DeliveryModule` can reach the
 * read without importing the listener, the rebuild route or the `AuthModule`
 * behind it.
 */
@Injectable()
export class SearchQueryService {
  constructor(
    @InjectModel(SearchEntry.name) private readonly entries: Model<SearchEntryDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
  ) {}

  /**
   * The published pages that answer `input.q`, best first (spec §6.3–§6.6).
   *
   * **Two queries and a merge**, not one. Delivery's whole-document rule is
   * that a key with nothing published in the requested locale is served the
   * default locale's content, and search has to agree or a German reader
   * searching a half-translated site finds nothing for the pages they can in
   * fact read. A precomputed `servedLocales[]` would make it one query and was
   * rejected twice over: the fan-out is proportional to the content, and — the
   * fatal half — a single query over two locales would have to pick one
   * `$language` and be wrong about the other.
   */
  async search(ctx: SearchContext, input: SearchQuery): Promise<SearchResultView> {
    const requested = await this.window(ctx, input, input.locale, false)

    let fallback: ScoredEntry[] = []
    if (input.locale !== ctx.defaultLocale) {
      fallback = await this.window(ctx, input, ctx.defaultLocale, true)
    }

    // Existence, not matching: a key whose translation exists but does not
    // match must not be answered with the default locale's text, because a
    // reader clicking that hit is served the translation.
    //
    // Asked of `documents`, not of the index: the question is whether delivery
    // serves the translation, and it does so for a published row whether or
    // not that row is `searchable`. Asking the index instead would let a
    // translation the editor hid from search fall through to the default
    // locale's hit — a reader sent to a page hidden from search, with a
    // snippet in the wrong language.
    const candidates = [...new Set(fallback.map((hit) => hit.key))]
    const translated =
      candidates.length === 0
        ? new Set<string>()
        : new Set(
            // No explicit generic: mongoose reads the *field name* as the one
            // it takes, and infers `string[]` from the schema — spelling
            // `distinct<string>` instead names the field type and leaves the
            // result `unknown[]`.
            await this.documents.distinct('key', {
              projectId: new Types.ObjectId(ctx.projectId),
              envId: new Types.ObjectId(ctx.envId),
              locale: input.locale,
              key: { $in: candidates },
              publishedVersionId: { $ne: null },
              deletedAt: null,
            }),
          )

    const merged = mergeHits(requested, fallback, translated)
    const words = terms(input.q)
    const hits: SearchHitView[] = merged
      .slice(input.offset, input.offset + input.limit)
      .map((entry) => ({
        key: entry.key,
        title: entry.title,
        // Null **together**, always: a site appends `#` + `anchor` only when
        // there is one, and a heading with no anchor would be a link nowhere.
        heading: entry.sectionId === '' ? null : entry.heading,
        anchor: entry.sectionId === '' ? null : entry.sectionId,
        snippet: snippet(entry.text, words),
        score: entry.score,
        locale: entry.locale,
        ...(entry.fallback ? { fallbackLocale: ctx.defaultLocale } : {}),
      }))

    return {
      hits,
      // The merged window's size: 200 entries are read per locale, so this is
      // at most 400 where a fallback list was merged in — and exact for
      // everything a caller can reach, which `offset + limit` caps at 200.
      total: merged.length,
      _meta: { q: input.q, locale: input.locale, limit: input.limit, offset: input.offset },
    }
  }

  /**
   * One locale's window of matches, at most `SEARCH_WINDOW` of them.
   *
   * `$text: { $search: q }` takes `q` as a **string value**, never as a
   * fragment of a query object and never as a regular expression — Mongo's own
   * grammar inside it is a feature and cannot reach the query document.
   * `prefix` matches `folders` by equality on an array member, because
   * `folders` holds every ancestor, and the denied folders by `$nin` on the
   * same array; `tags` by `$all`. Nothing here is built out of a caller's
   * string.
   *
   * The `$language` is the one `languageFor` gives for *this* locale, which is
   * the same function the write side stemmed with.
   */
  private async window(
    ctx: SearchContext,
    input: SearchQuery,
    locale: string,
    fallback: boolean,
  ): Promise<ScoredEntry[]> {
    const rows = await this.entries
      .find(
        {
          projectId: new Types.ObjectId(ctx.projectId),
          envId: new Types.ObjectId(ctx.envId),
          locale,
          $text: { $search: input.q, $language: languageFor(locale) },
          // `folders` holds every ancestor, so a page under a denied folder
          // holds that folder and `$nin` leaves it out — in the query, so
          // `total` and the paging count only what the key may read.
          ...(input.prefix || input.denied.length > 0
            ? {
                folders: {
                  ...(input.prefix ? { $eq: input.prefix } : {}),
                  ...(input.denied.length > 0 ? { $nin: [...input.denied] } : {}),
                },
              }
            : {}),
          ...(input.tags.length > 0 ? { tags: { $all: input.tags } } : {}),
        },
        {
          score: { $meta: 'textScore' },
          key: 1,
          title: 1,
          heading: 1,
          sectionId: 1,
          text: 1,
          locale: 1,
          updatedAt: 1,
        },
      )
      .sort({ score: { $meta: 'textScore' }, updatedAt: -1, key: 1, sectionId: 1 })
      .limit(SEARCH_WINDOW)
      .lean<
        {
          key: string
          title: string
          heading: string
          sectionId: string
          text: string
          locale: string
          updatedAt: Date
          score: number
        }[]
      >()
      .exec()
    return rows.map((row) => ({ ...row, fallback }))
  }
}
