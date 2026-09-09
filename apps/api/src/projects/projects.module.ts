import { Module, type OnApplicationBootstrap } from '@nestjs/common'
import { InjectModel, MongooseModule } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { AuthModule } from '../auth/auth.module'
import { EnvironmentsController } from '../environments/environments.controller'
import { EnvironmentsService } from '../environments/environments.service'
import {
  Environment,
  EnvironmentSchema,
  type EnvironmentDocument,
} from '../environments/schemas/environment.schema'
import { ProjectRoleGuard } from './guards/project-role.guard'
import { MembersController } from './members.controller'
import { MembershipsService } from './memberships.service'
import { ProjectsController } from './projects.controller'
import { ProjectsService } from './projects.service'
import { Membership, MembershipSchema, type MembershipDocument } from './schemas/membership.schema'
import { Project, ProjectSchema, type ProjectDocument } from './schemas/project.schema'

/**
 * Projects, their members and their environments.
 *
 * One module rather than three because they are one unit: creating a project
 * writes all three collections in a single transaction, and every environment
 * and member route is authorised by the same `ProjectRoleGuard`. Splitting
 * them would buy a pair of circular imports and nothing else.
 */
@Module({
  imports: [
    // For `SessionGuard`, which must run in front of `ProjectRoleGuard`, and
    // for the `User` model the member list joins against.
    AuthModule,
    MongooseModule.forFeature([
      { name: Project.name, schema: ProjectSchema },
      { name: Membership.name, schema: MembershipSchema },
      { name: Environment.name, schema: EnvironmentSchema },
    ]),
  ],
  controllers: [ProjectsController, MembersController, EnvironmentsController],
  providers: [ProjectsService, MembershipsService, EnvironmentsService, ProjectRoleGuard],
  // Every content route resolves its project through the guard and its
  // environment through `EnvironmentsService`.
  exports: [
    ProjectsService,
    MembershipsService,
    EnvironmentsService,
    ProjectRoleGuard,
    MongooseModule,
  ],
})
export class ProjectsModule implements OnApplicationBootstrap {
  constructor(
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Membership.name) private readonly memberships: Model<MembershipDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
  ) {}

  async onApplicationBootstrap() {
    // Mongoose builds these in the background as soon as the models compile.
    // Waiting means the very first request is already protected by the unique
    // slug, membership and environment-key indexes, rather than racing one
    // that is still building — the duplicate would be accepted, and no later
    // index build could remove it.
    await Promise.all([this.projects.init(), this.memberships.init(), this.environments.init()])
  }
}
