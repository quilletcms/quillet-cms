import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import type { HydratedDocument } from 'mongoose'

/** The GitHub account a row is linked to. `id` never changes; `login` can be renamed. */
@Schema({ _id: false })
export class GitHubIdentity {
  @Prop({ required: true })
  id!: number

  @Prop({ required: true })
  login!: string
}
const GitHubIdentitySchema = SchemaFactory.createForClass(GitHubIdentity)

/** The Google account a row is linked to: the OpenID `sub` claim, permanent. */
@Schema({ _id: false })
export class GoogleIdentity {
  @Prop({ required: true })
  id!: string
}
const GoogleIdentitySchema = SchemaFactory.createForClass(GoogleIdentity)

// The `!` on each field is the definite-assignment marker: Mongoose assigns
// these when it hydrates a document, which the compiler cannot see, and the
// alternative is turning `strictPropertyInitialization` off for the whole repo.
@Schema({ collection: 'users', timestamps: true })
export class User {
  // `lowercase` and `trim` are applied before the unique index is consulted, so
  // "Igor@Example.com " and "igor@example.com" cannot both be registered.
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string

  /** Absent for an account made by a provider sign-in that has never set a password. */
  @Prop()
  passwordHash?: string

  @Prop({ required: true })
  name!: string

  @Prop({ type: GitHubIdentitySchema })
  github?: GitHubIdentity

  @Prop({ type: GoogleIdentitySchema })
  google?: GoogleIdentity
}

export type UserDocument = HydratedDocument<User>
export const UserSchema = SchemaFactory.createForClass(User)

// Sparse: most rows carry neither link, and two rows must never claim one
// provider account. Matched by these ids, never by login or email once linked.
UserSchema.index({ 'github.id': 1 }, { unique: true, sparse: true })
UserSchema.index({ 'google.id': 1 }, { unique: true, sparse: true })
