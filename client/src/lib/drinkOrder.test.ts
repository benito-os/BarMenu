import { describe, expect, it } from "vitest";
import { applyDrinkOrder, nextSortOrder, reorderSection } from "./drinkOrder";

const d = (id: string, sortOrder: number) => ({ id, sortOrder });
const section = [d("a", 0), d("b", 1), d("c", 2)];

describe("reorderSection", () => {
  it("moves a drink down", () => {
    expect(reorderSection(section, "a", "c")).toEqual([d("b", 0), d("c", 1), d("a", 2)]);
  });

  it("moves a drink up", () => {
    expect(reorderSection(section, "c", "a")).toEqual([d("c", 0), d("a", 1), d("b", 2)]);
  });

  it("dropping on itself is a no-op", () => {
    expect(reorderSection(section, "b", "b")).toEqual([]);
  });

  it("an unknown id is a no-op", () => {
    expect(reorderSection(section, "x", "a")).toEqual([]);
    expect(reorderSection(section, "a", "x")).toEqual([]);
  });

  it("reuses the section's own positions, so other sections keep theirs", () => {
    expect(reorderSection([d("a", 3), d("b", 7), d("c", 9)], "c", "a")).toEqual([
      d("c", 3),
      d("a", 7),
      d("b", 9),
    ]);
  });

  it("separates equal positions so the new order holds", () => {
    expect(reorderSection([d("a", 1), d("b", 1), d("c", 1)], "c", "a")).toEqual([
      d("c", 1),
      d("a", 2),
      d("b", 3),
    ]);
  });

  it("does not mutate its input", () => {
    const input = [d("a", 0), d("b", 1)];
    reorderSection(input, "a", "b");
    expect(input).toEqual([d("a", 0), d("b", 1)]);
  });
});

describe("applyDrinkOrder", () => {
  it("writes the new positions and leaves other drinks untouched", () => {
    const other = d("z", 5);
    const cached = [d("a", 0), d("b", 1), other];
    const result = applyDrinkOrder(cached, [d("b", 0), d("a", 1)]);
    expect(result).toEqual([d("a", 1), d("b", 0), other]);
    expect(result[2]).toBe(other);
  });

  it("does not mutate the cached array or its drinks", () => {
    const cached = [d("a", 0), d("b", 1)];
    applyDrinkOrder(cached, [d("b", 0), d("a", 1)]);
    expect(cached).toEqual([d("a", 0), d("b", 1)]);
  });

  it("returns the same array when no drink changes", () => {
    const cached = [d("a", 0)];
    expect(applyDrinkOrder(cached, [d("x", 3)])).toBe(cached);
    expect(applyDrinkOrder(cached, [])).toBe(cached);
  });
});

describe("nextSortOrder", () => {
  it("starts an empty or unloaded menu at 1", () => {
    expect(nextSortOrder([])).toBe(1);
    expect(nextSortOrder(undefined)).toBe(1);
  });

  it("goes after the highest position, not after the count", () => {
    expect(nextSortOrder([d("a", 2), d("b", 9), d("c", 4)])).toBe(10);
  });

  it("handles equal positions", () => {
    expect(nextSortOrder([d("a", 3), d("b", 3)])).toBe(4);
    expect(nextSortOrder([d("a", 0), d("b", 0)])).toBe(1);
  });
});
