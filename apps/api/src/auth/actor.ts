/**
 * Who a request is being made by, as decided by whichever guard let it through.
 *
 * The dashboard signs in as a person; the CLI and any integration present an
 * API key, which is bound to a project and carries its own scopes (Task 6).
 * Everything downstream authorises against this one union rather than against
 * "is there a session cookie", so a new way to authenticate never has to be
 * threaded through the handlers.
 */
export type Actor =
  | { kind: 'user'; userId: string }
  | { kind: 'key'; keyId: string; projectId: string; envId: string | null; scopes: string[] }

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace -- the shape Express's own types are declared in.
  namespace Express {
    interface Request {
      /** Set by a guard. Optional because an unguarded route has no actor. */
      actor?: Actor
    }
  }
}

/**
 * An actor as it is stored on the content it wrote: `user:<userId>` or
 * `key:<keyId>`.
 *
 * A string with the kind in front rather than a bare `ObjectId`, because the
 * two ids live in different collections and a reference that did not say which
 * one would have to be guessed at read time. It also keeps a CLI key nameable
 * in a history view — "who changed this" has an honest answer when the answer
 * is a machine.
 */
export function actorRef(actor: Actor): string {
  return actor.kind === 'user' ? `user:${actor.userId}` : `key:${actor.keyId}`
}
