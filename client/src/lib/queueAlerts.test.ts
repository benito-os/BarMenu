import { describe, expect, it } from "vitest";
import { newOrderIds, pendingOrderIds, queueTabTitle } from "./queueAlerts";

describe("newOrderIds", () => {
  it("returns nothing on first load even with many orders", () => {
    expect(newOrderIds(null, ["a", "b", "c", "d", "e"])).toEqual([]);
  });
  it("reports a new id", () => {
    expect(newOrderIds(new Set(["a", "b"]), ["a", "b", "c"])).toEqual(["c"]);
  });
  it("reports the new order when one is served and one arrives in the same poll", () => {
    expect(newOrderIds(new Set(["a", "b"]), ["b", "c"])).toEqual(["c"]);
  });
  it("does not report ids already seen", () => {
    expect(newOrderIds(new Set(["a", "b"]), ["a", "b"])).toEqual([]);
  });
  it("reports nothing when an order only leaves", () => {
    expect(newOrderIds(new Set(["a", "b"]), ["a"])).toEqual([]);
  });
  it("reports a different order after one leaves", () => {
    expect(newOrderIds(new Set(["a"]), ["b"])).toEqual(["b"]);
  });
  it("handles empty lists", () => {
    expect(newOrderIds(null, [])).toEqual([]);
    expect(newOrderIds(new Set(), [])).toEqual([]);
    expect(newOrderIds(new Set(["a"]), [])).toEqual([]);
    expect(newOrderIds(new Set(), ["a", "b"])).toEqual(["a", "b"]);
  });
});

describe("pendingOrderIds", () => {
  it("keeps requested and in_progress only", () => {
    const orders = [
      { id: "1", status: "requested" },
      { id: "2", status: "in_progress" },
      { id: "3", status: "served" },
    ] as const;
    expect(pendingOrderIds(orders as never)).toEqual(["1", "2"]);
  });
});

describe("queueTabTitle", () => {
  it("adds the count badge when orders are pending", () => {
    expect(queueTabTitle(3, "Bar Flores")).toBe("(3) Bar Flores");
  });
  it("is the plain title when nothing is pending", () => {
    expect(queueTabTitle(0, "Bar Flores")).toBe("Bar Flores");
  });
});
