import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, type HydratedDocument, type Types } from 'mongoose'

/**
 * One access group, as the project row stores it. Paths and bodies name it;
 * its view carries the id too, and keys and limits hold it by that id.
 */
@Schema({ _id: true })
export class AccessGroup {
  _id!: Types.ObjectId

  @Prop({ required: true })
  name!: string

  @Prop({ type: Date, required: true })
  createdAt!: Date
}
const AccessGroupSchema = SchemaFactory.createForClass(AccessGroup)

/**
 * One limit, as the project row stores it: a folder (`path` slash-terminated)
 * or a data lake (`path` is its name), and the groups whose keys read it. An
 * empty `groupIds` is read by no key — a limit never becomes public by losing
 * its groups.
 */
@Schema({ _id: false })
export class AccessLimitRow {
  // `type: String` spelled out: the decorator metadata for a union is `Object`.
  @Prop({ type: String, required: true, enum: ['folder', 'lake'] })
  kind!: 'folder' | 'lake'

  @Prop({ required: true })
  path!: string

  @Prop({ type: [SchemaTypes.ObjectId], default: [] })
  groupIds!: Types.ObjectId[]

  @Prop({ type: Date, required: true })
  updatedAt!: Date

  /** The actor that last changed it, as `actorRef` writes one: `user:<userId>`. */
  @Prop({ required: true })
  updatedBy!: string
}
const AccessLimitSchema = SchemaFactory.createForClass(AccessLimitRow)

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

  /**
   * The groups a delivery key may belong to, so that content limited to them
   * is read by their keys and no others. A key names its group by `_id`, so a
   * rename touches this row and nothing else.
   *
   * The project's rather than an environment's: a group is about who reads,
   * and the same reader reads every environment.
   *
   * No stored default, here or on `accessLimits`: a default is written back
   * by any `save()` of a document read from a row that lacks the field, so a
   * stale document saved after a group or limit was written would replace
   * them with `[]` and make limited content public. Absent — on a row written
   * before access groups existed, or on a project that never had one — reads
   * as `[]` everywhere; see `limitsOf`.
   */
  @Prop({ type: [AccessGroupSchema], default: undefined })
  accessGroups?: AccessGroup[]

  /**
   * The folders and data lakes only some delivery keys may read. Content no
   * limit names is public: every delivery key of the environment reads it.
   * Absent on a row that never had a limit, which limits nothing.
   */
  @Prop({ type: [AccessLimitSchema], default: undefined })
  accessLimits?: AccessLimitRow[]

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
