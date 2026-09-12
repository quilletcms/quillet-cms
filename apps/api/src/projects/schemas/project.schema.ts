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
