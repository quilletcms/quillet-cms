import type { ContentContext } from '../documents/context'
import type { EnvironmentDocument } from '../environments/schemas/environment.schema'

/**
 * The same request, addressed at the source environment.
 *
 * Its own function rather than a spread at each call site, and named for what
 * it is: §10 promises "the source is read, never written", and the one thing
 * that makes that promise checkable is that every read of the source goes
 * through a context produced here — which is never handed to `writeInSession`,
 * `removeInSession` or `publishInSession` anywhere in this module.
 *
 * The actor and the role travel unchanged: the guards have already established
 * that this actor may read this project, and an environment-bound key never
 * reaches here (§10, `assertMayReadSource`).
 */
export function sourceContextOf(ctx: ContentContext, source: EnvironmentDocument): ContentContext {
  return { project: ctx.project, environment: source, actor: ctx.actor, role: ctx.role }
}
