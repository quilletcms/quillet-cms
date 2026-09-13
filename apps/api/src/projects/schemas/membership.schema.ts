import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose'
import { SchemaTypes, Types, type HydratedDocument } from 'mongoose'
import { ROLES, type Role } from '../roles'

/**
 * One person's role in one project. This row is what makes a project visible
 * at all: `ProjectRoleGuard` answers 404 when it is missing, so a project with
 * no membership is a project nobody can reach — which is why creating one is
 * transactional.
 */
@Schema({ collection: 'memberships', timestamps: true })
export class Membership {
  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  userId!: Types.ObjectId

  @Prop({ type: SchemaTypes.ObjectId, required: true, index: true })
  projectId!: Types.ObjectId

  // `type: String` spelled out: `Role` is a union, and the decorator metadata
  // TypeScript emits for a union is `Object`, which Mongoose cannot map.
  @Prop({ type: String, required: true, enum: ROLES })
  role!: Role
}

export type MembershipDocument = HydratedDocument<Membership>
export const MembershipSchema = SchemaFactory.createForClass(Membership)

// Unique, so a second `POST /members` for the same person cannot quietly leave
// two rows with different roles behind and make access depend on which one a
// query happens to return first. It doubles as the index the guard reads on
// every single project-scoped request.
MembershipSchema.index({ userId: 1, projectId: 1 }, { unique: true })
