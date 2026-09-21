import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { NO_LANGUAGE } from '../language'

/**
 * One stretch of one published document's text, in one locale, under one
 * heading (spec §3.1).
 *
 * A collection of its own rather than fields on `documents`, because MongoDB
 * allows **one** text index per collection: spending `documents`' one on the
 * public half would leave the dashboard's internal search — which wants to
 * search drafts, titles and keys — with nowhere to go. Separate, the index is
 * a thing a listener maintains and a route reads, and a text index over a
 * collection every write path touches is not write amplification on that path.
 *
 * There is **no `searchable` column and there never will be**: an entry exists
 * exactly when the document is searchable, so the flag is a fact about the
 * write and not about the row. Nothing downstream has to remember to filter.
 *
 * `timestamps` is off and `updatedAt` is written by hand. The rebuild sweeps
 * with it — every entry a pass did not touch is one it did not write — and a
 * stamp Mongoose sets behind a `bulkWrite` is one this code cannot reason
 * about.
 */
@Schema({ collection: 'search_entries', timestamps: false })
export class SearchEntry {
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  projectId!: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true })
  envId!: Types.ObjectId

  /** The document's key. `_index` and `_schemas/…` are never indexed (§5.2). */
  @Prop({ required: true })
  key!: string

  /** The locale of the row the text came from — never the one it may be *served* to. */
  @Prop({ required: true })
  locale!: string

  /**
   * `''` for the document's own entry, the section's anchor otherwise, and the
   * fourth part of the identity.
   *
   * Served as a hit's `anchor` (§6.6): one stored field under the name a site
   * uses, because two spellings of one fact are a chance for them to disagree.
   * Not `required`, because `''` is the common case and Mongoose reads an
   * empty string as absent.
   */
  @Prop({ type: String, default: '' })
  sectionId!: string

  /** The document's title, or its last key segment — on *every* entry, so a section hit ranks on it. */
  @Prop({ type: String, default: '' })
  title!: string

  /** The section's heading text, `''` on the document's own entry. */
  @Prop({ type: String, default: '' })
  heading!: string

  /** Plain text, whitespace-collapsed. No Markdown, no HTML, no entities. */
  @Prop({ type: String, default: '' })
  text!: string

  /**
   * The Mongo text-search language for `locale` (§3.3), or `none`.
   *
   * Named `language` because that is what `language_override` defaults to, so
   * the text index below stems each entry by its own locale without declaring
   * anything — which is exactly what §3.3 says it relies on.
   */
  @Prop({ type: String, default: NO_LANGUAGE })
  language!: string

  /** The document's tags, copied, so `?tags=` filters without a join. */
  @Prop({ type: [String], default: [] })
  tags!: string[]

  /**
   * Every ancestor folder of the key, slash-terminated, `''` included:
   * `docs/guides/intro` gives `['', 'docs/', 'docs/guides/']`.
   *
   * What `?prefix=` matches, by **equality on an array member** — not by a
   * regular expression built from a caller's string, and not by a range whose
   * correctness would depend on where `/` sorts.
   */
  @Prop({ type: [String], default: [] })
  folders!: string[]

  /** The version the text was taken from: evidence, and what makes a rebuild able to say "unchanged". */
  @Prop({ type: SchemaTypes.ObjectId, required: true })
  publishedVersionId!: Types.ObjectId

  /** When the entry was written: the tiebreak under equal scores, and the rebuild's sweep. */
  @Prop({ type: Date, required: true })
  updatedAt!: Date
}

export type SearchEntryDocument = HydratedDocument<SearchEntry>
export const SearchEntrySchema = SchemaFactory.createForClass(SearchEntry)

// The text index, **compound**, with `projectId`, `envId` and `locale` in
// front. A compound text index requires every prefix key to be matched by
// equality, which every query here does, so a search scans one project's one
// environment's one locale rather than the whole collection. `tags` and
// `folders` are deliberately absent and cannot be there: a compound text index
// may not include a multikey field, so they are ordinary predicates applied to
// this index's matches.
//
// The weights are the site's MiniSearch boosts restated on Mongo's scale,
// which multiplies the weight into the per-field term score rather than into
// the document score — so the spread is wider here on purpose.
SearchEntrySchema.index(
  { projectId: 1, envId: 1, locale: 1, title: 'text', heading: 'text', text: 'text' },
  {
    weights: { title: 10, heading: 5, text: 1 },
    default_language: 'none',
    name: 'search_text',
  },
)
// The identity: one row per section per translation per environment, which is
// what makes a rebuild an idempotent `bulkWrite` of upserts.
SearchEntrySchema.index(
  { projectId: 1, envId: 1, key: 1, locale: 1, sectionId: 1 },
  { unique: true },
)
// Two indexes and no more. `{ projectId, envId, key }` — every entry of one
// key, which an unpublish and a delete take — is a strict prefix of the unique
// one above and would be built twice for nothing. `{ projectId, envId,
// folders }` is queried by nothing: the only `folders` predicate sits beside a
// `$text`, and a text query is served by the text index whatever else is
// indexed.
