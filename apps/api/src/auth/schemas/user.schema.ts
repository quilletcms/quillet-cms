import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import type { HydratedDocument } from 'mongoose'

// The `!` on each field is the definite-assignment marker: Mongoose assigns
// these when it hydrates a document, which the compiler cannot see, and the
// alternative is turning `strictPropertyInitialization` off for the whole repo.
@Schema({ collection: 'users', timestamps: true })
export class User {
  // `lowercase` and `trim` are applied before the unique index is consulted, so
  // "Igor@Example.com " and "igor@example.com" cannot both be registered.
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email!: string

  @Prop({ required: true })
  passwordHash!: string

  @Prop({ required: true })
  name!: string
}

export type UserDocument = HydratedDocument<User>
export const UserSchema = SchemaFactory.createForClass(User)
