import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import type { HydratedDocument } from 'mongoose'

// The `!` on each field is the definite-assignment marker: Mongoose assigns
// these when it hydrates a document, which the compiler cannot see.
@Schema({ collection: 'projects', timestamps: true })
export class Project {
  // `lowercase` and `trim` are applied before the unique index is consulted, so
  // a slug cannot be claimed twice under different casing. The slug is the
  // project's public name in every URL, which is why it is unique globally
  // rather than per owner.
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  slug!: string

  /**
   * The slugs this project had before it was renamed, oldest first.
   *
   * Each one stays an alias: `ProjectsService.bySlug` answers to it, so every
   * API, delivery and asset URL written with it keeps working, and no other
   * project can take it — until an owner removes it, which frees it for good.
   * The index below keeps one old slug from belonging to two projects; whether
   * a slug is one project's current slug *and* another's old one spans two
   * indexes, so the service checks that before it writes.
   */
  @Prop({ type: [String], default: [] })
  previousSlugs!: string[]

  @Prop({ required: true })
  name!: string

  /** Must always be one of `locales`; enforced in the service, not the schema. */
  @Prop({ required: true })
  defaultLocale!: string

  @Prop({ type: [String], required: true })
  locales!: string[]

  /**
   * A free-form bag for per-project preferences the API itself does not read.
   * Deliberately unmodelled: pinning a shape here would mean a migration every
   * time the dashboard wants to remember one more thing.
   */
  @Prop({ type: Object, default: {} })
  settings!: Record<string, unknown>

  /**
   * A counter bumped on every owner removal, and nothing else.
   *
   * It exists only to be written: `MembershipsService.remove` increments it so
   * that two concurrent owner removals collide on this one document — see the
   * comment there. Never exposed in a view; it is not a fact about the project
   * anyone outside that transaction has any use for.
   */
  @Prop({ type: Number, default: 0 })
  membersVersion!: number

  /**
   * The sum of `size` over the project's assets, kept by upload and delete in
   * one `findOneAndUpdate` each — which is what lets the quota be checked and
   * reserved atomically rather than aggregated on every listing.
   */
  @Prop({ type: Number, default: 0 })
  assetBytes!: number

  /** Added by `timestamps: true`; declared so callers can see it exists. */
  createdAt!: Date

  /** Also from `timestamps: true`; declared so callers can see it exists. */
  updatedAt!: Date
}

export type ProjectDocument = HydratedDocument<Project>
export const ProjectSchema = SchemaFactory.createForClass(Project)

// Partial because an empty array is indexed as one shared key: unique over
// every project, it would let only one project ever have no old slug at all.
ProjectSchema.index(
  { previousSlugs: 1 },
  { unique: true, partialFilterExpression: { previousSlugs: { $type: 'string' } } },
)
