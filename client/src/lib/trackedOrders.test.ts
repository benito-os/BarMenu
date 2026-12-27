import { describe, it, expect } from "vitest";
import type { TrackedOrder } from "./orderCookies";
import { activeDrinkIds, trackedOrderRows, type OrderSnapshot, type ServerOrder } from "./trackedOrders";

const entry = (id: string, drinkId?: string): TrackedOrder => ({
  orderId: id,
  drinkName: `name ${id}`,
  timestamp: 1,
  ...(drinkId ? { drinkId } : {}),
});
const server = (id: string, status: ServerOrder["status"], drinkId = "d1"): ServerOrder => ({
  id,
  drinkId,
  status,
  guestName: "Alex",
  comments: null,
  asMocktail: false,
});
const snapshot = (orders: ServerOrder[], requestedIds = orders.map((o) => o.id)): OrderSnapshot => ({
  requestedIds,
  orders,
});

describe("activeDrinkIds", () => {
  const ids = (tracked: TrackedOrder[], snap?: OrderSnapshot) => Array.from(activeDrinkIds(tracked, snap));

  it.each(["requested", "in_progress"] as const)("counts a %s order", (status) => {
    expect(ids([entry("a", "d1")], snapshot([server("a", status)]))).toEqual(["d1"]);
  });

  it.each(["served", "cancelled"] as const)("does not count a %s order", (status) => {
    expect(ids([entry("a", "d1")], snapshot([server("a", status)]))).toEqual([]);
  });

  it("counts an order that has not been polled yet", () => {
    expect(ids([entry("a", "d1")])).toEqual(["d1"]);
    // Placed after the last request went out.
    expect(ids([entry("b", "d2"), entry("a", "d1")], snapshot([server("a", "served")]))).toEqual(["d2"]);
  });

  it("does not count an order the server no longer returns", () => {
    expect(ids([entry("a", "d1")], snapshot([], ["a"]))).toEqual([]);
  });

  it("keeps the drink ordered while any of its orders is active", () => {
    const tracked = [entry("b", "d1"), entry("a", "d1")];
    expect(ids(tracked, snapshot([server("a", "served"), server("b", "requested")]))).toEqual(["d1"]);
    expect(ids(tracked, snapshot([server("a", "served"), server("b", "cancelled")]))).toEqual([]);
  });

  it("takes the drink id from the server for an old cookie entry without one", () => {
    expect(ids([entry("a")])).toEqual([]);
    expect(ids([entry("a")], snapshot([server("a", "requested", "d9")]))).toEqual(["d9"]);
  });

  it("ignores a response for an order that is no longer tracked", () => {
    expect(ids([], snapshot([server("a", "requested")]))).toEqual([]);
  });
});

describe("trackedOrderRows", () => {
  const rows = (
    tracked: TrackedOrder[],
    snap: OrderSnapshot | undefined,
    { requestFailed = false, loaded = [] as string[] } = {},
  ) =>
    trackedOrderRows(tracked, snap, { requestFailed, loadedIds: new Set(loaded) }).map((r) =>
      r.kind === "active" ? `${r.id}:${r.status}` : `${r.id}:unavailable`,
    );

  it("shows a just-placed order as requested before any response", () => {
    expect(rows([entry("a")], undefined)).toEqual(["a:requested"]);
  });

  it("keeps the other rows when a second order is placed", () => {
    const tracked = [entry("b"), entry("a")];
    expect(rows(tracked, snapshot([server("a", "in_progress")]), { loaded: ["a"] })).toEqual([
      "a:in_progress",
      "b:requested",
    ]);
  });

  it("shows nothing for a reloaded order until the first answer", () => {
    expect(rows([entry("a")], undefined, { loaded: ["a"] })).toEqual([]);
  });

  it("shows a reloaded order as unavailable once a request has failed", () => {
    expect(rows([entry("a")], undefined, { requestFailed: true, loaded: ["a"] })).toEqual(["a:unavailable"]);
  });

  it("keeps the last known status, and a just-placed order, through a failed request", () => {
    const tracked = [entry("b"), entry("a")];
    expect(rows(tracked, snapshot([server("a", "in_progress")]), { requestFailed: true, loaded: ["a"] })).toEqual([
      "a:in_progress",
      "b:requested",
    ]);
  });

  it("has no row for served, cancelled or deleted orders", () => {
    const tracked = [entry("c"), entry("b"), entry("a")];
    const snap = snapshot([server("a", "served"), server("b", "cancelled")], ["a", "b", "c"]);
    expect(rows(tracked, snap, { requestFailed: true, loaded: ["a", "b", "c"] })).toEqual([]);
  });

  it("carries the server's details, and the cookie's guest name before that", () => {
    const [answered] = trackedOrderRows([entry("a")], snapshot([server("a", "requested")]), {
      requestFailed: false,
      loadedIds: new Set(),
    });
    expect(answered).toMatchObject({ drinkName: "name a", guestName: "Alex", asMocktail: false });
    const [fresh] = trackedOrderRows([{ ...entry("a"), guestName: "Sam" }], undefined, {
      requestFailed: false,
      loadedIds: new Set(),
    });
    expect(fresh).toMatchObject({ guestName: "Sam" });
  });
});
