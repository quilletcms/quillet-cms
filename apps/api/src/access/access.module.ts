import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { KeysModule } from '../keys/keys.module'
import { ProjectsModule } from '../projects/projects.module'
import { AccessController } from './access.controller'
import { AccessService } from './access.service'

/**
 * Access groups and limits: the management half.
 *
 * Imports the modules it stands on and is imported by none of them. The rows
 * live on the project (`ProjectsModule` exports its model and the guard), and
 * deleting a group asks the key collection whether a live key still belongs
 * to it (`KeysModule` exports that model). A key's own group is set through
 * `KeysController`, which reads the groups off the project the guard resolved
 * and so needs nothing from here but the pure rules in `access.ts`.
 */
@Module({
  imports: [AuthModule, KeysModule, ProjectsModule],
  controllers: [AccessController],
  providers: [AccessService],
})
export class AccessModule {}
