import { Injectable, type OnModuleDestroy } from '@nestjs/common'
import { isIP } from 'node:net'
import { Agent, fetch, type Response } from 'undici'
import { ConfigService } from '../config/config.module'
import { DnsResolver } from './dns-resolver'
import {
  BlockedAddressError,
  guardedLookup,
  PRIVATE_ADDRESS,
  UNRESOLVED_HOST,
  type LookupFn,
} from './egress-guard'

/** In-flight deliveries per process, and the agent's connection pool with it (§6.1). */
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

  constructor(resolver: DnsResolver, config: ConfigService) {
    this.lookup = guardedLookup(resolver, config.get().webhooks.allowPrivateNetworks)
    // undici's declared `connect.lookup` is `net.LookupFunction`, which is the
    // same call with a narrower `options`; the guard's own type stays as it is.
    this.agent = new Agent({ connections: CONNECTIONS, connect: { lookup: this.lookup as never } })
  }

  send(url: string, init: SendInit): Promise<Response> {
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
