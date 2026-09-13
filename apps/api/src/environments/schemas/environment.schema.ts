import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'

/** The environment every project is created with, and publishes to by default. */
export const DEFAULT_ENVIRONMENT_KEY = 'main'

/**
 * A named copy of a project's content — `main`, `staging`, a throwaway branch.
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

  /** Added by `timestamps: true`; declared so callers can see it exists. */
  createdAt!: Date
}

export type EnvironmentDocument = HydratedDocument<Environment>
export const EnvironmentSchema = SchemaFactory.createForClass(Environment)

// Per project, not globally: two projects may both have a `staging`.
EnvironmentSchema.index({ projectId: 1, key: 1 }, { unique: true })
