import { BlockList, isIPv4, isIPv6 } from 'node:net';

/** Private, local, shared, reserved, multicast and documentation ranges. */
const REFUSED_IPV4 = [
  '0.0.0.0/8',
  '10.0.0.0/8',
  '100.64.0.0/10',
  '127.0.0.0/8',
  '169.254.0.0/16', // also where clouds keep the credentials of a machine
  '172.16.0.0/12',
  '192.0.0.0/24',
  '192.0.2.0/24',
  '192.88.99.0/24',
  '192.168.0.0/16',
  '198.18.0.0/15',
  '198.51.100.0/24',
  '203.0.113.0/24',
  '224.0.0.0/4',
  '240.0.0.0/4',
];

/**
 * The other way round for IPv6: only 2000::/3 is public. That leaves out local addresses
 * and the forms that carry an IPv4 address, except for the two that are listed here.
 */
const PUBLIC_IPV6 = '2000::/3';
const REFUSED_IPV6 = [
  '2001::/23', // 2001::/32 carries an IPv4 address
  '2001:db8::/32',
  '2002::/16', // so does this one
  '3fff::/20',
];

const refusedIpv4 = listOf(REFUSED_IPV4, 'ipv4');
const publicIpv6 = listOf([PUBLIC_IPV6], 'ipv6');
const refusedIpv6 = listOf(REFUSED_IPV6, 'ipv6');

/** False for everything that is not a plain IP address. */
export function isPublicAddress(address: string): boolean {
  if (isIPv4(address)) return !refusedIpv4.check(address, 'ipv4');
  if (!isIPv6(address)) return false;
  return publicIpv6.check(address, 'ipv6') && !refusedIpv6.check(address, 'ipv6');
}

function listOf(ranges: string[], family: 'ipv4' | 'ipv6'): BlockList {
  const list = new BlockList();
  for (const range of ranges) {
    const [network = '', prefix] = range.split('/');
    list.addSubnet(network, Number(prefix), family);
  }
  return list;
}
