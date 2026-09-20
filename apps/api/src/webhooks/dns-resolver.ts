import { Injectable } from '@nestjs/common'
import dns, { type LookupAddress, type LookupAllOptions } from 'node:dns'

/**
 * The one thing about the egress guard that is injectable: where names come
 * from. `node:dns` in the process; a spy in the suite that makes a hostname
 * move to a private address between the form and the delivery.
 */
@Injectable()
export class DnsResolver {
  lookup(
    hostname: string,
    options: LookupAllOptions,
    callback: (err: NodeJS.ErrnoException | null, addresses: LookupAddress[]) => void,
  ): void {
    dns.lookup(hostname, options, callback)
  }
}
