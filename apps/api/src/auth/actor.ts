import type { KeyKind, Scope } from '../keys/scopes'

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
  | {
      kind: 'user'
      userId: string
      /**
       * Which credential the person presented: the dashboard's session cookie,
       * or a personal access token they minted for a terminal.
       *
       * A token *is* the person — every role check reads `kind` and `userId`
       * and is untouched by this — so `via` exists for the one rule that has to
       * tell them apart: a token may not mint or revoke tokens, or a leaked one
       * could outlive its own revocation by minting a successor (design §4.3).
       * `auth/me` reports it so a client can say how it is signed in.
       */
      via: 'session' | 'token'
      /** The token's public id, when `via` is `token`. Never a secret. */
      tokenId?: string
      /**
       * What a scoped token may do — set only when the token was minted with a
       * list, which is what a connected app's token is (design §5.5).
       *
       * Absent is the person, unrestricted: a session, or a terminal token
       * minted before scopes existed or without them. Present, the actor is
       * still the person for "which projects exist", but every other question
       * is answered by the key ladder against this list (`authoriseActor`), and
       * `ActorGuard` confines it to the routes that name themselves open to a
       * connected app. Never an empty list: the mint route refuses one.
       */
      scopes?: Scope[]
    }
  | {
      kind: 'key'
      keyId: string
      projectId: string
      /** The environment the key is bound to, or `null` for every environment in the project. */
      envId: string | null
      /** `delivery` keys are confined to `/d/v1`; `cli` keys work against the management API. */
      keyKind: KeyKind
      scopes: Scope[]
    }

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

/**
 * An actor as a rate-limit budget counts it: `user:<userId>`, `key:<keyId>` or
 * `token:<tokenId>`.
 *
 * Not `actorRef`, and the difference is the whole reason this exists. A
 * reference on content answers "who wrote this", and a personal access token is
 * the person — so content written with one says `user:<userId>`, which is the
 * truth. A budget answers "how much may this *credential* spend", and there a
 * token is a credential handed out on its own, revocable on its own, and
 * possibly sitting in a CI job: it spends its own allowance, exactly as a key
 * does (design §4.4), rather than eating into what its owner has left in the
 * browser.
 */
export function actorBudget(actor: Actor): string {
  if (actor.kind === 'key') return `key:${actor.keyId}`
  return actor.via === 'token' && actor.tokenId ? `token:${actor.tokenId}` : `user:${actor.userId}`
}
