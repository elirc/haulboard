import { isIPv6 } from 'node:net';

/**
 * The part of an address that one caller cannot change, for the key of a limit: an
 * IPv4 address, or the first 64 bits of an IPv6 address. The other 64 are theirs to
 * choose, so a limit on the whole address would never trigger.
 */
export function networkOf(ip: string): string {
  // How a server that listens on both kinds writes an IPv4 address.
  const ipv4 = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (ipv4) return ipv4;
  if (!isIPv6(ip)) return ip;

  const [before = '', after = ''] = ip.split('::');
  const start = before.split(':').filter(Boolean);
  const end = after.split(':').filter(Boolean);
  // "::" stands for all the groups that are missing, and they are zero.
  const missing = Math.max(0, 8 - start.length - end.length);
  const groups = [...start, ...Array<string>(missing).fill('0'), ...end];
  const network = groups.slice(0, 4).map((group) => parseInt(group, 16).toString(16));
  return `${network.join(':')}::/64`;
}
