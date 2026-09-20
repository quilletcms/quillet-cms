import { Injectable, type OnModuleDestroy } from '@nestjs/common'
import { isIP } from 'node:net'
import { Agent, fetch, type Response } from 'undici'
import { ConfigService } from '../config/config.module'
import { DnsResolver } from './dns-resolver'
import {
  BlockedAddressError,
  guardedLookup,
  isBlockedAddress,
  PRIVATE_ADDRESS,
  UNRESOLVED_HOST,
  type LookupFn,
} from './egress-guard'

/**
 * undici's per-origin connection pool, sized to the worker's own bound: §6.1
 * allows 8 in-flight deliveries per process, and that ceiling is the worker's
 * to enforce (Task 4) — this only stops one busy endpoint opening more sockets
 * than those deliveries can be using.
 */
export const CONNECTIONS = 8

export type SendInit = {
  method: 'POST'
  headers: Record<string, string>
  body: string
  signal: AbortSignal
}

/**
 * One `undici.Agent` for every delivery, built once: its `connect.lookup` is
 * the guarded one, so the address rule runs inside the connection rather
 * than before it. `redirect: 'manual'` on every request — a 3xx is answered,
 * never followed (§7.2).
 */
@Injectable()
export class WebhookHttpClient implements OnModuleDestroy {
  private readonly lookup: LookupFn
  private readonly agent: Agent
  private readonly allowPrivateNetworks: boolean

  constructor(resolver: DnsResolver, config: ConfigService) {
    this.allowPrivateNetworks = config.get().webhooks.allowPrivateNetworks
    this.lookup = guardedLookup(resolver, this.allowPrivateNetworks)
    // undici's declared `connect.lookup` is `net.LookupFunction`, which is the
    // same call with a narrower `options`; the guard's own type stays as it is.
    this.agent = new Agent({ connections: CONNECTIONS, connect: { lookup: this.lookup as never } })
  }

  /**
   * The literal's half of the socket check.
   *
   * `connect.lookup` is the whole guard for a *name*, but Node resolves
   * nothing for a host that is already an address — it dials it — so a
   * subscription pointing straight at `10.0.0.1` would never reach the
   * guarded lookup at all. The same classifier runs here, on the host of the
   * URL about to be dialled, and throws the same error the lookup throws, so
   * an attempt names the same §6.4 sentence either way.
   */
  async send(url: string, init: SendInit): Promise<Response> {
    const host = new URL(url).hostname.replace(/^\[(.*)\]$/, '$1')
    if (!this.allowPrivateNetworks && isIP(host) && isBlockedAddress(host)) {
      throw new BlockedAddressError(host)
    }
    return fetch(url, { ...init, dispatcher: this.agent, redirect: 'manual' })
  }

  /**
   * The creation-time check (§7.2): the same lookup, once, so an owner is
   * told at the form rather than in the log. A literal was classified by
   * `checkWebhookUrl` already and resolves to itself.
   */
  resolveForSave(host: string): Promise<string | null> {
    if (isIP(host)) return Promise.resolve(null)
    return new Promise((resolve) => {
      this.lookup(host, {}, (err) => {
        if (!err) resolve(null)
        else resolve(err instanceof BlockedAddressError ? PRIVATE_ADDRESS : UNRESOLVED_HOST)
      })
    })
  }

  async onModuleDestroy(): Promise<void> {
    await this.agent.close()
  }
}
