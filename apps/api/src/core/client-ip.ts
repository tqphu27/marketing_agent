import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

/**
 * One visitor's network, as a rate-limit key. An IPv6 customer is handed a whole /64, so its addresses count as one;
 * an IPv4 address written as IPv6 counts as the IPv4 address.
 */
export function networkOf(ip: string | undefined) {
  if (!ip) return 'unknown';
  const address = ip.split('%')[0].toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(address);
  if (mapped) return mapped[1];
  if (isIP(address) !== 6) return address;
  const [head, tail] = address.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return `${groups.slice(0, 4).map((group) => Number.parseInt(group, 16).toString(16)).join(':')}::/64`;
}

/** Addresses are personal data, so only a keyed hash of one is stored. */
export function hashNetwork(ip: string | undefined, secret: string) {
  return createHmac('sha256', secret).update(`ip:${networkOf(ip)}`).digest('base64url').slice(0, 22);
}
