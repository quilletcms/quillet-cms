import { Injectable, NotFoundException } from '@nestjs/common'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type ClientSession, type Connection, type Model } from 'mongoose'
import { FieldValidationException } from '../common/errors/field-error'
import { ConfigService } from '../config/config.module'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { checkWebhookUrl } from '../webhooks/egress-guard'
import { WebhookHttpClient } from '../webhooks/http-client'
import { WebhooksOutbox } from '../webhooks/outbox'
import { environmentNameFor } from './environment-key'
import { COULD_NOT_SAVE_ENVIRONMENT } from './preview-url'
import {
  DEFAULT_ENVIRONMENT_KEY,
  Environment,
  type EnvironmentDocument,
} from './schemas/environment.schema'

/** One environment a project is being created with. */
export type EnvironmentSpec = { key: string; name?: string }

/**
 * What a project gets when its creator named no environments at all.
 *
 * Unnamed, so it is named by the same rule as any other unnamed environment —
 * `Prod`, from `prod`. A conventional long name here would be the one
 * exception to that rule, and an exception is a second rule to explain.
 */
export const DEFAULT_ENVIRONMENTS: readonly EnvironmentSpec[] = [{ key: DEFAULT_ENVIRONMENT_KEY }]

const COULD_NOT_CREATE = 'Could not create the environment.'

@Injectable()
export class EnvironmentsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Environment.name) private readonly environments: Model<EnvironmentDocument>,
    private readonly outbox: WebhooksOutbox,
    private readonly http: WebhookHttpClient,
    private readonly config: ConfigService,
  ) {}

  /**
   * The environment a content route is addressing.
   *
   * Throws rather than returning `null` because every caller would otherwise
   * write the same `if` — and an unknown environment key is a 404 in all of
   * them, never a silent fall back to the default.
   */
  async byKey(projectId: string, key: string): Promise<EnvironmentDocument> {
    const found = Types.ObjectId.isValid(projectId)
      ? await this.environments
          .findOne({ projectId: new Types.ObjectId(projectId), key: key.trim().toLowerCase() })
          .exec()
      : null
    if (!found) throw new NotFoundException('No such environment.')
    return found
  }

  /**
   * Whether an environment is still there, read in a caller's session.
   *
   * A promotion asks it inside its transaction: one deleted between the guard
   * and the commit would otherwise read as "the source holds nothing" and turn
   * every entry of the call into a deletion (§8.8).
   */
  async existsInSession(session: ClientSession, id: Types.ObjectId): Promise<boolean> {
    const found = await this.environments.exists({ _id: id }).session(session).exec()
    return found !== null
  }

  /** Every environment in a project, the default first and the rest by key. */
  async list(projectId: string): Promise<EnvironmentDocument[]> {
    return this.environments
      .find({ projectId: new Types.ObjectId(projectId) })
      .sort({ isDefault: -1, key: 1 })
      .exec()
  }

  /**
   * The environments a project starts with, in the order they were asked for.
   *
   * Takes the session so they commit with the project itself: a project whose
   * environments are missing could not hold content at all, and one that got
   * half of them would be a project somebody has to repair by hand.
   *
   * `defaultKey` is the one that carries `isDefault`, and it is decided here
   * because this is the only moment it can be: `create` below deliberately
   * refuses to make a default, since moving one would have to say what happens
   * to everything already published against the old one.
   *
   * A name is optional per environment and derived from the key when it is
   * missing, so a caller listing three keys does not have to invent three
   * display names to get started.
   */
  async createAll(
    projectId: Types.ObjectId,
    specs: readonly EnvironmentSpec[],
    defaultKey: string,
    session?: ClientSession,
  ): Promise<EnvironmentDocument[]> {
    return this.environments.create(
      specs.map((spec) => ({
        projectId,
        key: spec.key,
        name: spec.name ?? environmentNameFor(spec.key),
        isDefault: spec.key === defaultKey,
      })),
      // `ordered` is not optional here: Mongoose refuses `create()` with a
      // session and more than one document without it, because the default
      // inserts them in parallel and a transaction's operations have to run one
      // at a time on their session. Ordered is also what this wants — the
      // environments are created in the order they were asked for, which is the
      // order the list comes back in when nothing distinguishes two of them.
      { session, ordered: true },
    )
  }

  /**
   * An additional environment. Never the default: the default is decided when
   * the project is created, and moving it is a separate operation that would
   * have to say what happens to everything published against the old one.
   */
  async create(projectId: string, key: string, name: string): Promise<EnvironmentDocument> {
    const session = await this.connection.startSession()
    try {
      let created: EnvironmentDocument | undefined
      // A transaction, so the environment and its webhook row commit together
      // (§5) — and a duplicate key aborts both, which is what the 422 means.
      await session.withTransaction(async () => {
        created = await this.createInSession(session, {
          projectId: new Types.ObjectId(projectId),
          key,
          name,
        })
      })
      if (!created) throw new Error('The environment transaction committed nothing.')
      this.outbox.wake()
      return created
    } catch (err) {
      if (isDuplicateKeyOn(err, 'key')) {
        throw new FieldValidationException(
          { key: 'This project already has an environment with that key.' },
          COULD_NOT_CREATE,
        )
      }
      throw err
    } finally {
      await session.endSession()
    }
  }

  /**
   * The row and the `environment.created` webhook row, in a caller's session.
   *
   * Extracted so the clone commits its environment through the same two writes
   * this route does (§6): a cloned environment is created the way any
   * environment is, and a second copy of this pair is how one of them would
   * come to raise the event and the other not. `_id` is the caller's when it
   * has one — a clone writes every content row under an id minted before the
   * first chunk, and the environment row has to carry that very id.
   */
  async createInSession(
    session: ClientSession,
    input: { _id?: Types.ObjectId; projectId: Types.ObjectId; key: string; name: string },
  ): Promise<EnvironmentDocument> {
    const [environment] = await this.environments.create(
      [
        {
          ...(input._id ? { _id: input._id } : {}),
          projectId: input.projectId,
          key: input.key,
          name: input.name,
          isDefault: false,
        },
      ],
      { session },
    )
    await this.outbox.enqueue(session, {
      projectId: environment.projectId,
      envId: environment._id,
      type: 'environment.created',
      occurredAt: environment.createdAt,
      data: { environment: { key: environment.key, name: environment.name } },
    })
    return environment
  }

  /**
   * The two things an owner may change about an environment that exists.
   *
   * Never the key and never `isDefault`: the key is what published content is
   * addressed by, and moving the default would have to say what happens to
   * everything published against the old one. A field left out of the body is
   * left alone, which is what lets the dialog send only what its form holds.
   */
  async patch(
    environment: EnvironmentDocument,
    input: { name?: string; previewUrl?: string | null },
  ): Promise<EnvironmentDocument> {
    if (input.name !== undefined) environment.name = input.name
    if (input.previewUrl !== undefined) {
      environment.previewUrl =
        input.previewUrl === null ? null : await this.checkPreviewUrl(input.previewUrl)
    }
    await environment.save()
    return environment
  }

  /**
   * The webhook address rule, asked rather than restated (§5, webhooks §7.2).
   *
   * The CMS never fetches this URL — the editor's browser does — so the check
   * is defence in depth rather than egress control (§8). It is still the same
   * check, and the same sentences, because an owner who has learned what
   * `Do not put a username or password in the URL.` means on the Webhooks tab
   * should not meet a second wording of it on the Environments tab.
   */
  private async checkPreviewUrl(raw: string): Promise<string> {
    const { allowHttp, allowPrivateNetworks } = this.config.get().webhooks
    const check = checkWebhookUrl(raw, { allowHttp, allowPrivateNetworks })
    if (!check.ok) {
      throw new FieldValidationException({ previewUrl: check.sentence }, COULD_NOT_SAVE_ENVIRONMENT)
    }
    const sentence = await this.http.resolveForSave(check.host)
    if (sentence) {
      throw new FieldValidationException({ previewUrl: sentence }, COULD_NOT_SAVE_ENVIRONMENT)
    }
    return raw.trim()
  }
}
