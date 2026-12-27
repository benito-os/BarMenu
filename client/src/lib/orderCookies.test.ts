import { describe, it, expect } from "vitest";
import {
  parseTrackedOrders,
  serializeTrackedOrders,
  MAX_ORDER_COOKIE_VALUE_BYTES,
  MAX_TRACKED_ORDERS,
  type TrackedOrder,
} from "./orderCookies";

const cookie = (value: string) => `barflores_orders=${value}`;
const raw = (v: unknown) => cookie(encodeURIComponent(JSON.stringify(v)));
const order = (i: number, extra: Partial<TrackedOrder> = {}): TrackedOrder => ({
  orderId: `id-${i}`,
  drinkName: `Drink ${i}`,
  guestName: `Guest ${i}`,
  timestamp: 1000 + i,
  ...extra,
});

describe("parseTrackedOrders", () => {
  it("round trips", () => {
    const orders = [order(2), order(1)];
    expect(parseTrackedOrders(cookie(serializeTrackedOrders(orders)))).toEqual(orders);
  });

  it("returns [] for a missing cookie or empty string", () => {
    expect(parseTrackedOrders("")).toEqual([]);
    expect(parseTrackedOrders("other=1; foo=bar")).toEqual([]);
  });

  it("returns [] for malformed JSON", () => {
    expect(parseTrackedOrders(cookie("%7Bnot-json"))).toEqual([]);
    expect(parseTrackedOrders(cookie("%E0%A4%A"))).toEqual([]);
  });

  it.each([[{ a: 1 }], ["text"], [null], [42], [true]])("returns [] for non-array JSON %j", (v) => {
    expect(parseTrackedOrders(raw(v))).toEqual([]);
  });

  it("drops junk entries and keeps good ones", () => {
    const good = order(1);
    const result = parseTrackedOrders(
      raw([null, 5, "x", [], { orderId: "" }, { orderId: 7 }, {}, good, { drinkName: "no id" }]),
    );
    expect(result).toEqual([good]);
  });

  it("defaults and coerces other fields", () => {
    expect(parseTrackedOrders(raw([{ orderId: "a", drinkName: 5, guestName: 9, timestamp: "x" }]))).toEqual([
      { orderId: "a", drinkName: "", timestamp: 0 },
    ]);
  });

  it("keeps a drinkId, and still reads entries written without one", () => {
    const withId = order(2, { drinkId: "drink-2" });
    const old = order(1);
    const parsed = parseTrackedOrders(cookie(serializeTrackedOrders([withId, old])));
    expect(parsed).toEqual([withId, old]);
    expect("drinkId" in parsed[1]).toBe(false);
  });

  it("drops a drinkId that is not a non-empty string", () => {
    const parsed = parseTrackedOrders(
      raw([
        { orderId: "a", drinkName: "d", timestamp: 1, drinkId: 7 },
        { orderId: "b", drinkName: "d", timestamp: 1, drinkId: "" },
      ]),
    );
    expect(parsed.map((o) => "drinkId" in o)).toEqual([false, false]);
  });

  it("finds the cookie among others and handles = inside the value", () => {
    const o = order(1, { guestName: "a=b=c" });
    const header = `x=1; ${cookie(serializeTrackedOrders([o]))}; y=2`;
    expect(parseTrackedOrders(header)).toEqual([o]);
    const odd = cookie(JSON.stringify([{ orderId: "k==", drinkName: "d", timestamp: 1 }]));
    expect(parseTrackedOrders(odd)[0].orderId).toBe("k==");
  });
});

describe("serializeTrackedOrders", () => {
  it("caps the count and keeps the newest", () => {
    const orders = Array.from({ length: 15 }, (_, i) => order(i));
    const parsed = parseTrackedOrders(cookie(serializeTrackedOrders(orders)));
    expect(parsed).toHaveLength(MAX_TRACKED_ORDERS);
    expect(parsed[0].orderId).toBe("id-0");
  });

  it("stays under the byte budget with long non-ASCII names, keeping the newest", () => {
    const long = "é".repeat(80);
    const orders = Array.from({ length: 10 }, (_, i) =>
      order(i, { guestName: long, drinkName: "日本酒".repeat(20) }),
    );
    const value = serializeTrackedOrders(orders);
    expect(value.length).toBeLessThanOrEqual(MAX_ORDER_COOKIE_VALUE_BYTES);
    const parsed = parseTrackedOrders(cookie(value));
    expect(parsed.length).toBeGreaterThan(0);
    expect(parsed.length).toBeLessThan(10);
    expect(parsed.map((o) => o.orderId)).toEqual(orders.slice(0, parsed.length).map((o) => o.orderId));
  });

  it("truncates a single oversized entry instead of dropping it", () => {
    const value = serializeTrackedOrders([order(1, { guestName: "😀".repeat(2000), drinkName: "x".repeat(5000) })]);
    expect(value.length).toBeLessThanOrEqual(MAX_ORDER_COOKIE_VALUE_BYTES);
    const parsed = parseTrackedOrders(cookie(value));
    expect(parsed).toHaveLength(1);
    expect(parsed[0].orderId).toBe("id-1");
    expect(parsed[0].guestName!.length).toBeGreaterThan(0);
  });

  it("fits a full set of ordinary orders with drink ids in the byte budget", () => {
    const uuid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
    const orders = Array.from({ length: MAX_TRACKED_ORDERS }, (_, i) =>
      order(i, { orderId: uuid(i), drinkId: uuid(100 + i) }),
    );
    const parsed = parseTrackedOrders(cookie(serializeTrackedOrders(orders)));
    expect(parsed).toEqual(orders);
  });

  it("does not throw on lone surrogates", () => {
    expect(() => serializeTrackedOrders([order(1, { guestName: "\uD83D" })])).not.toThrow();
  });
});
