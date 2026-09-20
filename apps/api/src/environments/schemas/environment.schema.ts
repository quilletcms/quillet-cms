import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/**
 * The environment a project gets when whoever created it named none, and the
 * one it publishes to by default.
 *
 * `prod` rather than `main`: a branch is called `main` and an environment is
 * not a branch — the word pulled the wrong mental model across from git, where
 * `main` is the line of development rather than the place a reader sees. Only
 * new projects are affected. Nothing in the API resolves an environment by
 * name — the default is the row with `isDefault`, and every other one is
 * addressed by the key in the URL — so a project created before this keeps
 * `main` and keeps working.
 */
export const DEFAULT_ENVIRONMENT_KEY = 'prod'

/**
 * A named copy of a project's content — `prod`, `staging`, a throwaway branch.
 * Content rows carry an environment id, so this is the axis every delivery
 * query filters on.
 */
@Schema({ collection: 'environments', timestamps: true })
export class Environment {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  projectId!: Types.ObjectId

  /** Unique within the project, and the value that appears in delivery URLs. */
  @Prop({ required: true, lowercase: true, trim: true })
  key!: string

  @Prop({ required: true })
  name!: string

  @Prop({ default: false })
  isDefault!: boolean

  /**
   * Where the customer's own site turns a preview token into a page (§3).
   *
   * On the environment rather than on the project because a preview is a read
   * of *one* environment's drafts: a staging site and a production site are
   * two deployments, and one address for both would open a draft of `staging`
   * on the machine serving `prod`. `null` is the state every environment
   * starts in, and the state the mint route refuses.
   */
  @Prop({ type: String, default: null })
  previewUrl!: string | null

  /** Added by `timestamps: true`; declared so callers can see it exists. */
  createdAt!: Date
}

export type EnvironmentDocument = HydratedDocument<Environment>
export const EnvironmentSchema = SchemaFactory.createForClass(Environment)

// Per project, not globally: two projects may both have a `staging`.
EnvironmentSchema.index({ projectId: 1, key: 1 }, { unique: true })
