import { describe, expect, it } from "vitest";
import { OPEN_ORDER_STATUSES, ORDER_STATUSES, allowedTransitions, canTransition, statusesThatCanBecome } from "./orderStatus";

describe("order workflow", () => {
  it("moves forward one step at a time", () => {
    expect(canTransition("requested", "in_progress")).toBe(true);
    expect(canTransition("in_progress", "served")).toBe(true);
    expect(canTransition("requested", "served")).toBe(false);
  });

  it("allows cancelling until an order is served", () => {
    expect(canTransition("requested", "cancelled")).toBe(true);
    expect(canTransition("in_progress", "cancelled")).toBe(true);
    expect(canTransition("served", "cancelled")).toBe(false);
  });

  it("treats served and cancelled as final", () => {
    for (const to of ORDER_STATUSES) {
      expect(canTransition("served", to)).toBe(false);
      expect(canTransition("cancelled", to)).toBe(false);
    }
  });

  it("never moves backwards or to the same status", () => {
    expect(canTransition("in_progress", "requested")).toBe(false);
    for (const status of ORDER_STATUSES) expect(canTransition(status, status)).toBe(false);
  });

  it("allows nothing from an unknown status", () => {
    expect(allowedTransitions("bogus")).toEqual([]);
    expect(canTransition("bogus", "served")).toBe(false);
    expect(canTransition("requested", "bogus")).toBe(false);
  });

  it("knows which statuses are still open (what a details edit is guarded by)", () => {
    expect(OPEN_ORDER_STATUSES).toEqual(["requested", "in_progress"]);
  });

  it("lists which statuses can become a target (what the batch update filters on)", () => {
    expect(statusesThatCanBecome("in_progress")).toEqual(["requested"]);
    expect(statusesThatCanBecome("served")).toEqual(["in_progress"]);
    expect(statusesThatCanBecome("cancelled")).toEqual(["requested", "in_progress"]);
    expect(statusesThatCanBecome("requested")).toEqual([]);
    expect(statusesThatCanBecome("bogus")).toEqual([]);
  });
});
