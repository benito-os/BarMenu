import { describe, expect, it } from "vitest";
import {
  MAX_TRACKED_KEYS,
  ORDER_WINDOW_MS,
  createOrderLimiter,
  rateLimitKey,
  refusedAllowance,
} from "./order-rate-limit";

describe("rateLimitKey", () => {
  it("keeps an IPv4 address as it is, including when written as IPv6", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("::ffff:203.0.113.7")).toBe("203.0.113.7");
  });

  it("groups an IPv6 /64 into one bucket", () => {
    const a = rateLimitKey("2001:db8:abcd:12:1111:2222:3333:4444");
    const b = rateLimitKey("2001:0db8:abcd:0012:ffff:ffff:ffff:ffff");
    expect(a).toBe("2001:db8:abcd:12::/64");
    expect(b).toBe(a);
    expect(rateLimitKey("2001:db8:abcd:13::1")).not.toBe(a);
  });

  it("expands :: and ignores a zone id", () => {
    expect(rateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(rateLimitKey("::1")).toBe("0:0:0:0::/64");
  });

  it("has a bucket for a missing address", () => {
    expect(rateLimitKey(undefined)).toBe("unknown");
    expect(rateLimitKey("")).toBe("unknown");
  });
});

describe("createOrderLimiter", () => {
  const setup = () => {
    let time = 1_000_000;
    const limiter = createOrderLimiter(() => time);
    return { limiter, advance: (ms: number) => (time += ms) };
  };

  it("allows up to the limit of created orders, then refuses with a wait time", () => {
    const { limiter, advance } = setup();
    for (let i = 0; i < 3; i++) {
      expect(limiter.check("net", 3)).toEqual({ allowed: true });
      limiter.recordOrder("net");
      advance(60_000);
    }
    // First order was 3 minutes ago, so 57 minutes remain.
    expect(limiter.check("net", 3)).toEqual({ allowed: false, retryAfterSeconds: 57 * 60 });
  });

  it("lets the oldest order age out of the rolling hour", () => {
    const { limiter, advance } = setup();
    limiter.recordOrder("net");
    advance(30 * 60_000);
    limiter.recordOrder("net");
    expect(limiter.check("net", 2).allowed).toBe(false);
    advance(30 * 60_000 + 1);
    expect(limiter.check("net", 2).allowed).toBe(true);
  });

  it("does not spend the order budget on refused requests", () => {
    const { limiter } = setup();
    for (let i = 0; i < 10; i++) limiter.recordRefused("net");
    expect(limiter.check("net", 3)).toEqual({ allowed: true });
    limiter.recordOrder("net");
    limiter.recordOrder("net");
    expect(limiter.check("net", 3).allowed).toBe(true);
  });

  it("still stops a flood of refused requests, on a looser allowance", () => {
    const { limiter, advance } = setup();
    expect(refusedAllowance(3)).toBe(30);
    expect(refusedAllowance(10)).toBe(50);
    for (let i = 0; i < 30; i++) limiter.recordRefused("net");
    expect(limiter.check("net", 3).allowed).toBe(false);
    advance(ORDER_WINDOW_MS + 1);
    expect(limiter.check("net", 3).allowed).toBe(true);
  });

  it("keeps networks apart and is off when the limit is 0", () => {
    const { limiter } = setup();
    limiter.recordOrder("a");
    expect(limiter.check("a", 1).allowed).toBe(false);
    expect(limiter.check("b", 1).allowed).toBe(true);
    expect(limiter.check("a", 0)).toEqual({ allowed: true });
  });

  it("forgets idle networks and never tracks more than the ceiling", () => {
    const { limiter, advance } = setup();
    limiter.recordOrder("old");
    advance(ORDER_WINDOW_MS + 1);
    limiter.prune();
    expect(limiter.size).toBe(0);

    for (let i = 0; i < MAX_TRACKED_KEYS + 50; i++) limiter.recordRefused(`net-${i}`);
    expect(limiter.size).toBe(MAX_TRACKED_KEYS);
    // The most recent networks are the ones kept.
    limiter.recordOrder(`net-${MAX_TRACKED_KEYS + 49}`);
    expect(limiter.check(`net-${MAX_TRACKED_KEYS + 49}`, 1).allowed).toBe(false);
  });
});
