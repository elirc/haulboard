import { Inject, Injectable } from '@nestjs/common';
import type { LookupAddress } from 'node:dns';
import { lookup, Resolver } from 'node:dns/promises';
import { isIP, type LookupFunction } from 'node:net';
import { APP_CONFIG, type AppConfig } from '../../config/config';
import { InvalidInputError } from '../../platform/http/errors';
import { isPublicAddress } from './public-address';

/** Leaves some of the five seconds of a request for the request itself. */
const LOOKUP_TIMEOUT_MS = 3000;

/**
 * One text for "does not exist" and "is private", so that nobody can use us to find out
 * which names exist in our own network.
 */
const NOT_PUBLIC = 'We cannot find a public address for this host';

export class TargetRefusedError extends Error {
  override readonly name = 'TargetRefusedError';
}

/** Decides where a webhook may go. See "Addresses that customers give us" in the docs. */
@Injectable()
export class WebhookTargets {
  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** For a URL that somebody saves, so that they hear about a mistake right away. */
  async assertAllowed(url: string): Promise<void> {
    try {
      const target = new URL(url);
      if (target.username || target.password) {
        throw new TargetRefusedError('Leave the user name and password out of the address');
      }
      this.assertProtocol(target);
      await this.addressesOf(withoutBrackets(target.hostname));
    } catch (error) {
      if (!(error instanceof TargetRefusedError)) throw error;
      throw new InvalidInputError(error.message, [{ path: 'url', message: error.message }]);
    }
  }

  /**
   * The check for a request, because a name can lead somewhere else by now. The request has
   * to use the `lookup` that this returns: it connects to exactly the addresses that were
   * checked. With a check before the request the name would be looked up twice, and
   * whoever runs that name can give two different answers.
   */
  lookupFor(url: URL): LookupFunction {
    this.assertProtocol(url);
    // Node never looks up a host that is an address already.
    const host = withoutBrackets(url.hostname);
    if (isIP(host)) this.assertPublic([{ address: host, family: isIP(host) }]);

    return (hostname, options, callback) => {
      this.addressesOf(hostname).then(
        (addresses) => {
          const [first] = addresses;
          if (options.all) callback(null, addresses);
          else callback(null, first?.address ?? '', first?.family);
        },
        (error: Error) => callback(error, ''),
      );
    };
  }

  /** Rejects or returns nothing when there is no address. */
  async resolve(hostname: string): Promise<LookupAddress[]> {
    const family = isIP(hostname);
    if (family) return [{ address: hostname, family }];
    // Knows `localhost` and the hosts file, which are not in the DNS. But it keeps one of a few
    // threads busy for as long as the name server is silent, whether we still wait or not.
    // Customers choose the name server, so this is only for a developer machine.
    if (this.config.WEBHOOK_TARGETS === 'any') return lookup(hostname, { all: true });

    const resolver = this.newResolver();
    const timer = setTimeout(() => resolver.cancel(), LOOKUP_TIMEOUT_MS);
    // One of the two is enough: many hosts have no IPv6 address.
    const [ipv4, ipv6] = await Promise.all([
      resolver.resolve4(hostname).catch(() => []),
      resolver.resolve6(hostname).catch(() => []),
    ]).finally(() => clearTimeout(timer));
    return [
      ...ipv4.map((address) => ({ address, family: 4 })),
      ...ipv6.map((address) => ({ address, family: 6 })),
    ];
  }

  /** Tests give it a name server of their own. */
  newResolver(): Resolver {
    return new Resolver();
  }

  private async addressesOf(hostname: string): Promise<LookupAddress[]> {
    let addresses: LookupAddress[] = [];
    try {
      addresses = await this.resolve(hostname);
    } catch {
      // The same as no addresses.
    }
    this.assertPublic(addresses);
    return addresses;
  }

  private assertProtocol({ protocol }: URL): void {
    if (this.config.WEBHOOK_TARGETS === 'public' && protocol !== 'https:') {
      throw new TargetRefusedError('Use an address that starts with https://');
    }
  }

  /** One address that is not public is enough to refuse, because Node may choose that one. */
  private assertPublic(addresses: LookupAddress[]): void {
    const allowed =
      this.config.WEBHOOK_TARGETS === 'any' ||
      addresses.every(({ address }) => isPublicAddress(address));
    if (addresses.length === 0 || !allowed) throw new TargetRefusedError(NOT_PUBLIC);
  }
}

/** `[::1]` in a URL is the address `::1`. */
const withoutBrackets = (hostname: string): string => hostname.replace(/^\[|\]$/g, '');
