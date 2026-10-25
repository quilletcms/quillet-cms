import { Injectable } from '@nestjs/common'
import { EventEmitter2 } from '@nestjs/event-emitter'
import { InjectConnection, InjectModel } from '@nestjs/mongoose'
import { Types, type Connection, type Model } from 'mongoose'
import { FieldValidationException, type FieldErrors } from '../common/errors/field-error'
import { MAX_USED_BY } from '../common/errors/in-use'
import { isDuplicateKeyOn } from '../db/duplicate-key'
import { INDEX_KEY } from '../documents/key.util'
import {
  DocumentVersion,
  type DocumentVersionDocument,
} from '../documents/schemas/document-version.schema'
import { Document, type DocumentDocument } from '../documents/schemas/document.schema'
import {
  DEFAULT_ENVIRONMENTS,
  EnvironmentsService,
  type EnvironmentSpec,
} from '../environments/environments.service'
import { CHOOSE_FROM_LIST, isKnownLocale } from '../locales/catalogue'
import { bindingsMovedBy, DefaultLocaleInUseException } from './binding-move'
import { LocaleInUseException, type LocaleReferrer, type LocaleUse } from './locale-in-use'
import { MembershipsService } from './memberships.service'
import { PROJECT_LOCALES_CHANGED, type ProjectLocalesChangedEvent } from './projects.events'
import { PROJECT_SEARCH_CHANGED, type ProjectSearchChangedEvent } from './search.events'
import { searchEnabled } from './search-setting'
import { type Role } from './roles'
import { Project, type ProjectDocument } from './schemas/project.schema'

/** What `POST /projects` accepts, once the controller has parsed it. */
export type CreateProjectInput = {
  slug: string
  name: string
  defaultLocale: string
  locales: string[]
  /**
   * The environments the project is born with, or absent for the default one.
   *
   * Absent and empty are the same answer here — the controller's schema
   * refuses an empty array outright, because a project with no environment
   * could hold no content and "I want none" is never what somebody means.
   */
  environments?: EnvironmentSpec[]
  /** Which of them carries `isDefault`; the first, when it is not said. */
  defaultEnvironment?: string
  settings?: Record<string, unknown>
}

/**
 * What `PATCH /projects/:project` accepts.
 *
 * A new `slug` renames the project and keeps the old one as an alias (see
 * `Project.previousSlugs`).
 */
export type UpdateProjectInput = {
  slug?: string
  name?: string
  defaultLocale?: string
  locales?: string[]
  settings?: Record<string, unknown>
}

const COULD_NOT_CREATE = 'Could not create the project.'
const COULD_NOT_UPDATE = 'Could not update the project.'
const SLUG_TAKEN = 'That slug is already taken.'

@Injectable()
export class ProjectsService {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    @InjectModel(Project.name) private readonly projects: Model<ProjectDocument>,
    @InjectModel(Document.name) private readonly documents: Model<DocumentDocument>,
    // Read here for one question only: what a folder's `_index` says its
    // `defaultSchema` is, which decides whether moving the default locale would
    // move a binding.
    @InjectModel(DocumentVersion.name)
    private readonly versions: Model<DocumentVersionDocument>,
    private readonly memberships: MembershipsService,
    private readonly environments: EnvironmentsService,
    private readonly events: EventEmitter2,
  ) {}

  /**
   * Creates the project, the caller's `owner` membership and its environments
   * as one atomic unit.
   *
   * All three or none: a project with no membership is invisible to everyone
   * including its creator — `ProjectRoleGuard` answers 404 without one — and it
   * would still hold the slug forever, because the slug index is global. A
   * project with no environment could not hold content. Neither state has a
   * repair path through the API, so neither is allowed to exist.
   */
  async create(userId: string, input: CreateProjectInput): Promise<ProjectDocument> {
    // Checked before the session opens: a rule the caller can fix by editing
    // the form should not cost a transaction. The catalogue first, then the
    // relation between the two fields: a tag that is not a locale at all is
    // the more fundamental complaint.
    this.assertCatalogued(input.locales, input.defaultLocale, new Set(), COULD_NOT_CREATE)
    this.assertDefaultIsListed(
      input.defaultLocale,
      input.locales,
      'defaultLocale',
      COULD_NOT_CREATE,
    )

    // The same shape of rule for environments, and in the same place: both are
    // "a list, and one of them is the default", and both are worth answering
    // before a transaction is opened.
    const environments =
      input.environments && input.environments.length > 0
        ? input.environments
        : [...DEFAULT_ENVIRONMENTS]
    const defaultEnvironment = input.defaultEnvironment ?? environments[0].key
    this.assertDefaultIsListed(
      defaultEnvironment,
      environments.map((environment) => environment.key),
      'defaultEnvironment',
      COULD_NOT_CREATE,
      'Choose one of the project environments as the default.',
    )

    // An old slug is still somebody's address. The unique index cannot see
    // across the two fields, so this is a read, and a project renamed into
    // this slug between the read and the insert is the one race left open.
    if (await this.projects.exists({ previousSlugs: input.slug }).exec()) {
      throw new FieldValidationException({ slug: SLUG_TAKEN }, COULD_NOT_CREATE)
    }

    const session = await this.connection.startSession()
    try {
      let created: ProjectDocument | undefined
      // `withTransaction` rather than a manual start/commit/abort: it also
      // retries the whole callback on the transient errors a replica set can
      // raise mid-election, which a hand-rolled version silently would not.
      await session.withTransaction(async () => {
        const [project] = await this.projects.create(
          [
            {
              slug: input.slug,
              name: input.name,
              defaultLocale: input.defaultLocale,
              locales: input.locales,
              settings: input.settings ?? {},
            },
          ],
          { session },
        )
        await this.memberships.grant(project._id, new Types.ObjectId(userId), 'owner', session)
        await this.environments.createAll(project._id, environments, defaultEnvironment, session)
        created = project
      })
      // Unreachable: `withTransaction` propagates whatever the callback threw.
      // Present so the return type is honest without a non-null assertion.
      if (!created) throw new Error('The project transaction committed nothing.')
      return created
    } catch (err) {
      if (isDuplicateKeyOn(err, 'slug')) {
        throw new FieldValidationException({ slug: SLUG_TAKEN }, COULD_NOT_CREATE)
      }
      throw err
    } finally {
      await session.endSession()
    }
  }

  /**
   * The project with this slug, or the one that had it before a rename.
   *
   * `null` when there is no such project — the guard turns that into a 404.
   * The current slug is asked first and the old ones only on a miss, so the
   * ordinary request costs the one indexed read it always has.
   */
  async bySlug(slug: string): Promise<ProjectDocument | null> {
    const wanted = slug.trim().toLowerCase()
    return (
      (await this.projects.findOne({ slug: wanted }).exec()) ??
      (await this.projects.findOne({ previousSlugs: wanted }).exec())
    )
  }

  /**
   * Stops an old slug answering for this project, and frees it.
   *
   * `false` when the slug is not one of the project's old ones — its current
   * slug included, which is renamed rather than forgotten.
   */
  async forgetPreviousSlug(project: ProjectDocument, slug: string): Promise<boolean> {
    const wanted = slug.trim().toLowerCase()
    if (!project.previousSlugs.includes(wanted)) return false
    project.previousSlugs = project.previousSlugs.filter((one) => one !== wanted)
    await project.save()
    return true
  }

  /**
   * Every project this person belongs to, with the role they hold in each,
   * oldest membership first. Membership is the only visibility.
   *
   * The membership rows are the list — the projects are looked up from them —
   * so the order is the one the docblock has always claimed (a `$in` returns
   * index order, not membership order), and the role travels with the project
   * rather than costing a second request per row.
   */
  async listFor(userId: string): Promise<{ project: ProjectDocument; role: Role }[]> {
    const memberships = await this.memberships.forUser(userId)
    if (memberships.length === 0) return []
    const projects = await this.projects
      .find({ _id: { $in: memberships.map((row) => row.projectId) } })
      .exec()
    const byId = new Map(projects.map((project) => [String(project._id), project]))
    // `flatMap` rather than `map`: a membership whose project has been removed
    // is a row this list cannot describe, and `undefined` is not a project.
    return memberships.flatMap((row) => {
      const project = byId.get(String(row.projectId))
      return project ? [{ project, role: row.role }] : []
    })
  }

  async update(project: ProjectDocument, input: UpdateProjectInput): Promise<ProjectDocument> {
    const locales = input.locales ?? project.locales
    const defaultLocale = input.defaultLocale ?? project.defaultLocale

    // Only what is being *added* is held to the catalogue. A tag the project
    // already holds — one that predates the list, or one a later release
    // pruned — survives every save that leaves it alone, so the list can
    // change without a migration and a project is never locked out of
    // renaming itself.
    this.assertCatalogued(locales, defaultLocale, new Set(project.locales), COULD_NOT_UPDATE)

    // The message goes on the field the caller would have to change, which
    // depends on which of the two they were moving.
    if (input.defaultLocale !== undefined) {
      this.assertDefaultIsListed(defaultLocale, locales, 'defaultLocale', COULD_NOT_UPDATE)
    } else if (!locales.includes(defaultLocale)) {
      throw new FieldValidationException(
        {
          locales: `Keep ${defaultLocale}: it is the project's default locale. Change the default locale first.`,
        },
        COULD_NOT_UPDATE,
      )
    }

    // `null` unless the slug actually moves: sending the one it has is not a rename.
    const nextSlug = input.slug !== undefined && input.slug !== project.slug ? input.slug : null
    if (nextSlug !== null && (await this.slugBelongsElsewhere(project, nextSlug))) {
      throw new FieldValidationException({ slug: SLUG_TAKEN }, COULD_NOT_UPDATE)
    }

    const removed = project.locales.filter((locale) => !locales.includes(locale))
    if (removed.length > 0) await this.assertLocalesUnused(project, removed)

    // Before anything is assigned, and after the cheap field rules: moving the
    // default locale moves every binding in the project with it.
    if (defaultLocale !== project.defaultLocale) {
      await this.assertBindingsStay(project, defaultLocale)
    }

    // Read before the assignments below overwrite them: what a delivery read
    // resolves against is the project's *locales*, so a change to either is a
    // change to every published answer in every environment at once.
    const localesMoved =
      defaultLocale !== project.defaultLocale || !sameLocales(locales, project.locales)
    // The *resolved* value, not the key: a `settings` that never carried
    // `search` reads as on, so a save that adds `{ enabled: true }` has moved
    // nothing and must not drop and rebuild the index for nothing.
    const searchWas = searchEnabled(project)

    if (nextSlug !== null) {
      // The slug being left becomes an old one, and one being taken back stops
      // being one: a project never answers to its own slug twice.
      project.previousSlugs = [
        ...project.previousSlugs.filter((one) => one !== nextSlug),
        project.slug,
      ]
      project.slug = nextSlug
    }
    if (input.name !== undefined) project.name = input.name
    if (input.settings !== undefined) project.settings = input.settings
    project.locales = locales
    project.defaultLocale = defaultLocale
    let saved: ProjectDocument
    try {
      saved = await project.save()
    } catch (err) {
      if (isDuplicateKeyOn(err, 'slug') || isDuplicateKeyOn(err, 'previousSlugs')) {
        throw new FieldValidationException({ slug: SLUG_TAKEN }, COULD_NOT_UPDATE)
      }
      throw err
    }

    // A rename is announced the way a locale change is: every cached delivery
    // answer names this project's assets by the slug it was resolved under.
    if (localesMoved || nextSlug !== null) await this.announceLocales(saved)
    if (searchEnabled(saved) !== searchWas) await this.announceSearch(saved)
    return saved
  }

  /** Whether another project answers to `slug`, as its current slug or an old one. */
  private async slugBelongsElsewhere(project: ProjectDocument, slug: string): Promise<boolean> {
    const holder = await this.projects
      .exists({ _id: { $ne: project._id }, $or: [{ slug }, { previousSlugs: slug }] })
      .exec()
    return holder !== null
  }

  /**
   * Tells whoever holds a resolved answer that it was resolved against locales
   * this project no longer has, or under a slug it no longer has.
   *
   * An event rather than a call into the delivery cache, for the reason
   * publishing raises one: `DeliveryModule` imports this module, so a call in
   * the other direction would be a cycle — and projects have no business
   * knowing that a cache exists at all. Awaited, like a publish, so the 200 is
   * already a promise that nothing stale is addressable.
   */
  private async announceLocales(project: ProjectDocument): Promise<void> {
    const environments = await this.environments.list(project._id.toString())
    const event: ProjectLocalesChangedEvent = {
      projectId: project._id.toString(),
      envIds: environments.map((environment) => environment._id.toString()),
    }
    await this.events.emitAsync(PROJECT_LOCALES_CHANGED, event)
  }

  /**
   * Tells the search index that this project's switch moved (§5.6).
   *
   * An event rather than a call into the index, for the reason
   * `announceLocales` raises one: `SearchModule` imports this one, so a call in
   * the other direction would be a cycle. Awaited, so turning search *off*
   * answers 200 only once the text is out of the database — which is the whole
   * point of the switch. Turning it on is a backfill the listener deliberately
   * does not await (§5.1).
   */
  private async announceSearch(project: ProjectDocument): Promise<void> {
    const environments = await this.environments.list(project._id.toString())
    const event: ProjectSearchChangedEvent = {
      projectId: project._id.toString(),
      envIds: environments.map((environment) => environment._id.toString()),
      enabled: searchEnabled(project),
    }
    await this.events.emitAsync(PROJECT_SEARCH_CHANGED, event)
  }

  /**
   * A rule Zod cannot express, because it relates two fields to each other.
   * Raised on `field`, so the form highlights the input the caller must fix.
   *
   * `listed` is what the default has to be one of, and `sentence` says which
   * list that is: the same shape of mistake is made about locales and about
   * environments, and being told to choose a locale when the environment is
   * the thing that is wrong is worse than not being told at all.
   */
  private assertDefaultIsListed(
    chosen: string,
    listed: string[],
    field: string,
    message: string,
    sentence = 'Choose one of the project locales as the default.',
  ): void {
    if (listed.includes(chosen)) return
    throw new FieldValidationException({ [field]: sentence }, message)
  }

  /**
   * Every tag not already on the project must be in the catalogue. All the
   * offending indices at once, so a form with three typos is told three things
   * rather than one per round trip.
   */
  private assertCatalogued(
    locales: string[],
    defaultLocale: string,
    known: ReadonlySet<string>,
    message: string,
  ): void {
    const fields: FieldErrors = {}
    locales.forEach((locale, index) => {
      if (!known.has(locale) && !isKnownLocale(locale))
        fields[`locales.${index}`] = CHOOSE_FROM_LIST
    })
    if (!known.has(defaultLocale) && !isKnownLocale(defaultLocale)) {
      fields.defaultLocale = CHOOSE_FROM_LIST
    }
    if (Object.keys(fields).length > 0) throw new FieldValidationException(fields, message)
  }

  /**
   * A default locale with a binding read from it stays where it is.
   *
   * Every binding in this API is read from a row at the project's default
   * locale — a key's from its default-locale row, a folder's from the
   * default-locale `_index`, a component from `_schemas/<name>`, which may only
   * exist in the default locale at all. So this one `PATCH` moved every binding
   * in the project at once, touching no document: the folder still visibly said
   * "everything here is a post" while every document in it was bound to
   * nothing, and a body bound to nothing is stored exactly as it was sent,
   * published that way and delivered that way. Four ordinary calls from
   * sanitised to a `<script>` on the public API. The same request made every
   * component unreadable and every explicitly-bound document unsavable as well,
   * which fails closed but does it silently and totally.
   *
   * Refused rather than rebound, and the refusal is what ends the class: six
   * routes to an unbound document were closed one at a time, all of them the
   * same shape — the binding lives somewhere other than the row it governs —
   * and guarding the *move* makes that row immovable instead of chasing each
   * thing that can move it. Every document is stamped with the binding its body
   * was written under as well (`Document.boundSchema`), which keeps existing
   * content bound if a row ever moves anyway; this is what stops it moving.
   *
   * The cost is real and is the trade taken: a project that holds a component
   * cannot change its default locale, because a schema exists only in the
   * default locale (slice 2 §2.1) and so cannot be prepared at the new one.
   * Moving a default locale under live components is a migration, not a form
   * field, and the previous behaviour was to perform it silently and wrongly.
   *
   * `bindingsMovedBy` is the reader; `usedBy` names the rows a binding is read
   * from, which are the rows that would have to move.
   */
  private async assertBindingsStay(project: ProjectDocument, after: string): Promise<void> {
    const environments = await this.environments.list(project._id.toString())
    const moved = await bindingsMovedBy(
      this.documents,
      this.versions,
      project._id,
      environments.map((environment) => ({ id: environment._id, key: environment.key })),
      project.defaultLocale,
      after,
    )
    if (moved.length > 0) throw new DefaultLocaleInUseException(after, moved)
  }

  /**
   * A locale with live documents in *any* environment stays.
   *
   * Removing it would leave those documents addressed by a locale the project
   * no longer resolves — unreachable through delivery and unlistable in the
   * dashboard, with no route that could bring them back. Deleted documents do
   * not count: a soft-deleted row is history, not content.
   *
   * Neither does a folder's `_index`, by exactly the rule
   * `EnvironmentDeletionService.counts` applies: "document" has to mean one
   * thing across this API, and it means what the management listing lists.
   * Refusing a removal by naming `landing/_index` would send somebody looking
   * for a row the tree does not show and the dashboard offers no way to
   * delete — a refusal nobody can act on. Folder metadata in a dropped locale
   * goes unreachable with the locale, which is the same thing that happens to
   * it when its environment goes.
   *
   * The referrers are one entry per key per environment, not per document: a
   * key translated in two removed locales is one thing for the caller to go
   * and fix, and naming it twice would spend two of the fifty slots on it.
   * Environments in key order, as every environment listing is, so the answer
   * reads the way the dashboard does.
   */
  private async assertLocalesUnused(project: ProjectDocument, removed: string[]): Promise<void> {
    const environments = await this.environments.list(project._id.toString())
    const envIds = environments.map((env) => env._id)
    const envKeys = environments.map((env) => env.key)

    const [result] = await this.documents
      .aggregate<{
        counts: { _id: string; documents: number }[]
        referrers: { _id: { key: string }; env: string | null }[]
      }>([
        {
          $match: {
            projectId: project._id,
            locale: { $in: removed },
            deletedAt: null,
            key: { $not: INDEX_KEY },
          },
        },
        {
          $facet: {
            counts: [{ $group: { _id: '$locale', documents: { $sum: 1 } } }, { $sort: { _id: 1 } }],
            referrers: [
              { $group: { _id: { envId: '$envId', key: '$key' } } },
              // The environment's key, looked up in the list read above: the
              // sort has to be by key, and a `$lookup` would be a second
              // collection to name for what is a handful of ids.
              {
                $addFields: {
                  env: { $arrayElemAt: [envKeys, { $indexOfArray: [envIds, '$_id.envId'] }] },
                },
              },
              { $sort: { env: 1, '_id.key': 1 } },
              { $limit: MAX_USED_BY },
            ],
          },
        },
      ])
      .exec()
    if (!result || result.counts.length === 0) return

    const uses: LocaleUse[] = result.counts.map((row) => ({
      locale: row._id,
      documents: row.documents,
    }))
    // `$arrayElemAt` at index -1 is `null`: an environment row that vanished
    // between the two reads. Its documents still count; it is named by nothing.
    const usedBy: LocaleReferrer[] = result.referrers.map((row) => ({
      env: row.env ?? '',
      key: row._id.key,
    }))
    throw new LocaleInUseException(uses, usedBy)
  }
}

/**
 * Whether two locale lists say the same thing.
 *
 * Order-sensitive on purpose: `locales` is the list the dashboard renders and
 * the CLI writes, so reordering it is a change somebody made — and treating it
 * as a no-op would be a cache invalidation quietly skipped for a reason nobody
 * could see in the diff.
 */
function sameLocales(next: string[], previous: string[]): boolean {
  return next.length === previous.length && next.every((locale, i) => locale === previous[i])
}
