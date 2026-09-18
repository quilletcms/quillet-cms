import { Injectable } from '@nestjs/common'
import { InjectModel } from '@nestjs/mongoose'
import type { Model } from 'mongoose'
import { Environment, type EnvironmentDocument } from '../environments/schemas/environment.schema'
import { ApiKey, type ApiKeyDocument } from '../keys/schemas/api-key.schema'
import { Project, type ProjectDocument } from '../projects/schemas/project.schema'
import type { Actor } from './actor'
import type { KeyMeView } from './views'

/**
 * Who a key is, in the words a client uses: its name, its project's slug and
 * its environment's key.
 *
 * The actor a guard leaves behind carries ids, because ids are what
 * authorisation needs and what a request must not pay to translate. `auth/me`
 * is the one route that asks the opposite question — "who am I?", from a CLI
 * that has just been handed a credential and wants to print what it is — so
 * this is where the three rows are read and turned back into names.
 *
 * It lives in the auth module rather than in the keys one because the question
 * is identity, not permission: `KeysService` deliberately knows nothing about
 * environments (`toKeyView` takes the project's own list for exactly that
 * reason), and this is the only place that has to name one. The models are
 * registered with `forFeature` here, as `AssetsModule` registers the document
 * models it reads — `ProjectsModule` imports `AuthModule`, so importing it back
 * would be a cycle.
 */
@Injectable()
export class KeyIdentityService {
  constructor(
    @InjectModel(ApiKey.name) private readonly keys: Model<ApiKeyDocument>,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
  ) {}

  /**
   * The view for a key actor, or `null` if the key or its project has gone
   * between the guard verifying it and this read — a race a caller sees as the
   * same refusal its next request would get.
   *
   * `env` is the environment's key, or `null` both for a key bound to none and
   * for one whose environment has since been deleted. The distinction
   * `KeyView.envDeleted` draws is not made here: this route answers "what am I"
   * for a credential holder who already knows, and the screen that audits a
   * project's keys is where that difference has to be visible.
   */
  async describe(actor: Extract<Actor, { kind: 'key' }>): Promise<KeyMeView | null> {
    const key = await this.keys.findOne({ keyId: actor.keyId }).exec()
    if (!key) return null

    const [project, environment] = await Promise.all([
      this.projects.findById(key.projectId).exec(),
      key.envId ? this.environments.findById(key.envId).exec() : null,
    ])
    if (!project) return null

    return {
      kind: 'key',
      keyId: key.keyId,
      name: key.name,
      project: project.slug,
      env: environment?.key ?? null,
      scopes: key.scopes,
    }
  }
}
