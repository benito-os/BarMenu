/**
 * The guest order rate limit: how many orders one network may place per
 * rolling hour. Pure (the clock is injected), so it is tested directly.
 *
 * What counts:
 *  - An order that was actually created counts against `limit` (the owner's
 *    "orders per hour" setting).
 *  - A request that was refused (bad body, unknown drink, drink out of stock)
 *    counts against a separate, looser allowance. Before, every attempt
 *    counted against the one budget: three taps on a drink that had just been
 *    86'd used up three of the whole party's ten orders, and ten junk requests
 *    from one phone locked out everyone on the same wifi for an hour.
 *
 * Keys: guests at one address share one public IP, so the limit is per
 * network, not per phone. An IPv6 client controls a whole /64 (2^64
 * addresses), so IPv6 is keyed by its /64 prefix; keyed by full address the
 * limit never triggers for anyone who rotates addresses.
 */

export const ORDER_WINDOW_MS = 60 * 60 * 1000;
/** Refused attempts allowed per window: five times the order limit, at least 30. */
export const refusedAllowance = (limit: number) => Math.max(30, limit * 5);
/** Hard ceiling on tracked networks, so the table cannot grow without bound. */
export const MAX_TRACKED_KEYS = 10_000;

/** The rate-limit bucket for a client address. */
export function rateLimitKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  let address = ip.trim().toLowerCase();
  const zone = address.indexOf("%");
  if (zone !== -1) address = address.slice(0, zone);
  // IPv4 written as IPv6 (::ffff:203.0.113.7) is the IPv4 client.
  const mapped = address.match(/^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (mapped) return mapped[1];
  if (!address.includes(":")) return address;

  // Expand "::" and keep the first four groups (the /64 network).
  const [head, tail] = address.split("::");
  const headGroups = head ? head.split(":") : [];
  const tailGroups = tail ? tail.split(":") : [];
  const groups =
    tail === undefined
      ? headGroups
      : [...headGroups, ...Array(Math.max(0, 8 - headGroups.length - tailGroups.length)).fill("0"), ...tailGroups];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":") + "::/64";
}

interface Bucket {
  orders: number[];
  refused: number[];
}

export type LimitDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

export function createOrderLimiter(now: () => number = Date.now) {
  const buckets = new Map<string, Bucket>();

  const fresh = (times: number[], cutoff: number) => times.filter((t) => t > cutoff);

  const read = (key: string): Bucket => {
    const cutoff = now() - ORDER_WINDOW_MS;
    const bucket = buckets.get(key) ?? { orders: [], refused: [] };
    return { orders: fresh(bucket.orders, cutoff), refused: fresh(bucket.refused, cutoff) };
  };

  const write = (key: string, bucket: Bucket) => {
    if (bucket.orders.length === 0 && bucket.refused.length === 0) {
      buckets.delete(key);
      return;
    }
    // Re-insert so the Map's order is "least recently active first".
    buckets.delete(key);
    buckets.set(key, bucket);
    if (buckets.size > MAX_TRACKED_KEYS) {
      prune();
      while (buckets.size > MAX_TRACKED_KEYS) {
        const oldest = buckets.keys().next().value as string;
        buckets.delete(oldest);
      }
    }
  };

  /** Drop networks with nothing left in the window. */
  function prune() {
    const cutoff = now() - ORDER_WINDOW_MS;
    for (const [key, bucket] of Array.from(buckets.entries())) {
      if (fresh(bucket.orders, cutoff).length === 0 && fresh(bucket.refused, cutoff).length === 0) {
        buckets.delete(key);
      }
    }
  }

  return {
    /** May this network place an order now? `limit` 0 or less disables the limit. */
    check(key: string, limit: number): LimitDecision {
      if (limit <= 0) return { allowed: true };
      const bucket = read(key);
      const retryAfter = (times: number[]) => Math.max(1, Math.ceil((times[0] + ORDER_WINDOW_MS - now()) / 1000));
      if (bucket.orders.length >= limit) return { allowed: false, retryAfterSeconds: retryAfter(bucket.orders) };
      if (bucket.refused.length >= refusedAllowance(limit)) {
        return { allowed: false, retryAfterSeconds: retryAfter(bucket.refused) };
      }
      return { allowed: true };
    },
    recordOrder(key: string) {
      const bucket = read(key);
      bucket.orders.push(now());
      write(key, bucket);
    },
    recordRefused(key: string) {
      const bucket = read(key);
      bucket.refused.push(now());
      write(key, bucket);
    },
    prune,
    get size() {
      return buckets.size;
    },
  };
}
