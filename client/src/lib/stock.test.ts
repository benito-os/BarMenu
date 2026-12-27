import { describe, it, expect } from "vitest";
import { nextOnHand } from "./stock";

describe("nextOnHand", () => {
  it("increments", () => {
    expect(nextOnHand(3, 1)).toBe(4);
    expect(nextOnHand(0, 1)).toBe(1);
  });
  it("decrements", () => {
    expect(nextOnHand(3, -1)).toBe(2);
    expect(nextOnHand(1, -1)).toBe(0);
  });
  it("clamps at zero", () => {
    expect(nextOnHand(0, -1)).toBe(0);
    expect(nextOnHand(2, -5)).toBe(0);
  });
  it("handles a large delta", () => {
    expect(nextOnHand(5, 1_000_000)).toBe(1_000_005);
    expect(nextOnHand(1_000_000, -999_999)).toBe(1);
  });
  it("treats a non-finite current as 0", () => {
    expect(nextOnHand(NaN, 1)).toBe(1);
    expect(nextOnHand(undefined as unknown as number, 2)).toBe(2);
    expect(nextOnHand(Infinity, 1)).toBe(1);
    expect(nextOnHand(NaN, -1)).toBe(0);
  });
  it("returns an integer for non-integer inputs", () => {
    expect(nextOnHand(2.7, 1)).toBe(3);
    expect(nextOnHand(2, 0.5)).toBe(2);
    expect(Number.isInteger(nextOnHand(1.5, -0.2))).toBe(true);
    expect(nextOnHand(0.4, -1)).toBe(0);
  });
  it("ignores a non-finite delta", () => {
    expect(nextOnHand(4, NaN)).toBe(4);
  });
});
