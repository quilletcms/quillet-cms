import { ForbiddenException, Injectable } from '@nestjs/common'
import { FieldValidationException } from '../common/errors/field-error'
import type { ContentContext } from '../documents/context'
import { identityOf } from '../documents/key.util'
import { EnvironmentsService } from '../environments/environments.service'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'
import { parseScope, type SyncScope } from '../sync/inputs'
import { SyncQueryService } from '../sync/sync-query.service'
import {
  classifyHead,
  decodeCursor,
  encodeCursor,
  metadataDiffers,
  missingRefsOf,
  type ComparePosition,
  type CompareStatus,
  type HeadFacts,
} from './compare'
import {
  BAD_CURSOR,
  COULD_NOT_COMPARE,
  MAX_SCOPE_DOCUMENTS,
  NO_SUCH_ENVIRONMENT,
  SAME_ENVIRONMENT,
  type CompareInput,
} from './inputs'
import { sourceContextOf } from './promotion-source'
import type { CompareItemView, CompareResponse, CompareSummary } from './views'

@Injectable()
export class PromotionService {
  constructor(
    private readonly environments: EnvironmentsService,
    private readonly queries: SyncQueryService,
  ) {}

  /**
   * How one environment stands against another, folder by folder and locale by
   * locale (§4).
   *
   * Reads and nothing else. It is what the dashboard shows and what a promotion
   * is later measured against, and a compare with a side effect would mean the
   * report changed the thing it is reporting on.
   *
   * Both sides are read with the same query and merged in key order, so a page
   * is two range scans and two `$in`s whatever the subtree holds. The summary
   * costs one more walk of each side and is computed **once**, on the first
   * page: paying for it per page would make draining a report cost the report's
   * size squared.
   */
  async compare(ctx: ContentContext, input: CompareInput): Promise<CompareResponse> {
    const scope = parseScope(ctx.project, input.scope, COULD_NOT_COMPARE)
    const source = await this.resolveSource(ctx, input.from, COULD_NOT_COMPARE)
    this.assertMayReadSource(ctx, source)
    const sourceCtx = sourceContextOf(ctx, source)

    const after = this.positionOf(input.cursor)
    await this.assertWithinBounds(sourceCtx, ctx, scope, source.key)

    // `limit + 1` from each side, merged and then cut: the merge can consume
    // rows from either side, so a page of `limit` needs `limit + 1` of each to
    // know whether there is another one.
    const page = { after, limit: input.limit }
    const [sourceHeads, targetHeads] = await Promise.all([
      this.queries.headsUnder(sourceCtx, scope, page),
      this.queries.headsUnder(ctx, scope, page),
    ])

    const merged = mergeHeads(sourceHeads, targetHeads)
    const trimmed = merged.slice(0, input.limit)
    const last = trimmed.at(-1) ?? null
    const nextCursor =
      merged.length > input.limit && last
        ? encodeCursor({ key: last.key, locale: last.locale })
        : null

    // Every key the target can answer this page's references with, in one
    // `$in`. Asked of the whole target rather than read off `targetHeads`,
    // which covers the scope only: a component the target already holds
    // outside the folders being compared is not dangling (§4.2).
    const referenced = [...new Set(trimmed.flatMap((pair) => pair.source?.refs ?? []))]
    const liveInTarget = await this.queries.liveKeysAmong(ctx, referenced)

    const items = trimmed.map((pair) => toItem(pair, liveInTarget, scope))

    return {
      from: source.key,
      to: ctx.environment.key,
      summary: after === null ? await this.summaryOf(sourceCtx, ctx, scope) : null,
      items,
      nextCursor,
    }
  }

  /**
   * The environment the body named, or the 422 that says why not (§4.1).
   *
   * A body field rather than a path segment, so an unknown source is a field
   * error the form can place rather than a 404 about the route. Shared by
   * compare and promote, because the two sentences are the same sentences.
   */
  async resolveSource(
    ctx: ContentContext,
    from: string,
    heading: string,
  ): Promise<EnvironmentDocument> {
    let source: EnvironmentDocument
    try {
      source = await this.environments.byKey(ctx.project._id.toString(), from)
    } catch {
      throw new FieldValidationException({ from: NO_SUCH_ENVIRONMENT }, heading)
    }
    if (source._id.equals(ctx.environment._id)) {
      throw new FieldValidationException({ from: SAME_ENVIRONMENT }, heading)
    }
    return source
  }

  /**
   * An environment-bound key may not read across the boundary it is bound to
   * (§10).
   *
   * `EnvironmentParamGuard` has already refused a key bound to anything but the
   * target, so a key that still carries a binding here is bound to the target
   * — and the source is the one environment this call reads that its binding
   * says nothing about. Refused before a row is read, and refused for compare
   * and promote alike: both are a read of the source.
   *
   * A 403 that names both environments rather than a 404 that hides one: the
   * key belongs to this project and both keys are its owner's own, so the
   * honest answer is the one whoever configured the CI job can act on.
   */
  assertMayReadSource(ctx: ContentContext, source: EnvironmentDocument): void {
    const actor = ctx.actor
    if (actor.kind !== 'key' || actor.envId === null) return
    throw new ForbiddenException(
      `This key is bound to ${ctx.environment.key} and cannot read ${source.key}.`,
    )
  }

  /** A cursor, or the 422 for one this API did not issue. */
  private positionOf(cursor: string | null): ComparePosition | null {
    if (cursor === null) return null
    const position = decodeCursor(cursor)
    if (position === null) {
      throw new FieldValidationException({ cursor: BAD_CURSOR }, COULD_NOT_COMPARE)
    }
    return position
  }

  /**
   * The size at which a report stops being a page (§4.5).
   *
   * A `countDocuments` per side, so the refusal is immediate rather than
   * arrived at by draining the thing it refuses. The sentence names the
   * environment that is over the bound, because "narrow it" is advice somebody
   * can only act on if they know which side is large.
   */
  private async assertWithinBounds(
    sourceCtx: ContentContext,
    ctx: ContentContext,
    scope: SyncScope[],
    fromKey: string,
  ): Promise<void> {
    const [source, target] = await Promise.all([
      this.queries.countUnder(sourceCtx, scope),
      this.queries.countUnder(ctx, scope),
    ])
    const over =
      source > MAX_SCOPE_DOCUMENTS
        ? fromKey
        : target > MAX_SCOPE_DOCUMENTS
          ? ctx.environment.key
          : null
    if (over === null) return
    throw new FieldValidationException(
      {
        scope: `This scope covers more than ${MAX_SCOPE_DOCUMENTS.toLocaleString('en-GB').replace(
          /,/g,
          ' ',
        )} documents in ${over}; narrow it.`,
      },
      COULD_NOT_COMPARE,
    )
  }

  /** The counts over the whole scope, one walk per side (§4.2). */
  private async summaryOf(
    sourceCtx: ContentContext,
    ctx: ContentContext,
    scope: SyncScope[],
  ): Promise<CompareSummary> {
    const [source, target] = await Promise.all([
      this.queries.remoteUnder(sourceCtx, scope),
      this.queries.remoteUnder(ctx, scope),
    ])
    const byIdentity = new Map(
      target.map((entry) => [identityOf(entry.key, entry.locale), entry] as const),
    )
    const summary: CompareSummary = { added: 0, changed: 0, removed: 0, unchanged: 0 }
    const seen = new Set<string>()
    for (const entry of source) {
      const identity = identityOf(entry.key, entry.locale)
      seen.add(identity)
      const found = byIdentity.get(identity)
      if (!found) summary.added += 1
      else if (found.hash === entry.hash) summary.unchanged += 1
      else summary.changed += 1
    }
    for (const entry of target) {
      if (!seen.has(identityOf(entry.key, entry.locale))) summary.removed += 1
    }
    return summary
  }
}

/** One `key@locale` as both sides hold it. */
type HeadPair = { key: string; locale: string; source: HeadFacts | null; target: HeadFacts | null }

/**
 * Two sorted lists, walked together in `(key, locale)` order.
 *
 * A merge rather than a map-and-sort, because both sides already arrive sorted
 * and the report's order *is* that order: building a map would throw the sort
 * away and then pay to recover it.
 */
function mergeHeads(source: HeadFacts[], target: HeadFacts[]): HeadPair[] {
  const pairs: HeadPair[] = []
  let left = 0
  let right = 0
  const before = (a: HeadFacts, b: HeadFacts): number =>
    a.key === b.key
      ? a.locale < b.locale
        ? -1
        : a.locale > b.locale
          ? 1
          : 0
      : a.key < b.key
        ? -1
        : 1
  while (left < source.length || right < target.length) {
    const a = source[left]
    const b = target[right]
    if (a && b && before(a, b) === 0) {
      pairs.push({ key: a.key, locale: a.locale, source: a, target: b })
      left += 1
      right += 1
    } else if (b === undefined || (a !== undefined && before(a, b) < 0)) {
      pairs.push({ key: a.key, locale: a.locale, source: a, target: null })
      left += 1
    } else {
      pairs.push({ key: b.key, locale: b.locale, source: null, target: b })
      right += 1
    }
  }
  return pairs
}

/** One merged pair, as the row the dashboard draws. */
function toItem(
  pair: HeadPair,
  liveInTarget: ReadonlySet<string>,
  scope: SyncScope[],
): CompareItemView {
  const status: CompareStatus = classifyHead(pair.source, pair.target)
  const shown = pair.source ?? pair.target
  // Unreachable: `mergeHeads` never produces a pair with neither side.
  if (!shown) throw new Error('Nothing to compare: neither environment holds this document.')
  return {
    key: pair.key,
    locale: pair.locale,
    status,
    type: shown.type,
    targetType: pair.target?.type ?? null,
    title: shown.title,
    sourceVersion: pair.source?.version ?? null,
    sourceHash: pair.source?.hash ?? null,
    targetVersion: pair.target?.version ?? null,
    targetHash: pair.target?.hash ?? null,
    metadataDiffers: metadataDiffers(pair.source, pair.target),
    // Empty for a `removed` row and for anything that is not a `json`
    // document: neither has a source body to point anywhere from.
    missingRefs:
      pair.source && pair.source.type === 'json'
        ? missingRefsOf(pair.source.refs, liveInTarget, scope)
        : [],
  }
}
