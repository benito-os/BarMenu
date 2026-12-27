import { describe, expect, it } from "vitest";
import { analyticsView } from "./analyticsView";

const row = (id: string, orderCount: number) => ({ id, orderCount, isNeverMade: orderCount === 0 });
const data = () => [row("b", 2), row("never", 0), row("a", 9), row("c", 5), row("d", 1)];
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

describe("analyticsView", () => {
  it("lists all drinks most ordered first without reordering the input", () => {
    const input = data();
    expect(ids(analyticsView(input, "all"))).toEqual(["a", "c", "b", "d", "never"]);
    expect(ids(input)).toEqual(["b", "never", "a", "c", "d"]);
  });

  it("keeps only never-made drinks", () => {
    expect(ids(analyticsView(data(), "never-made"))).toEqual(["never"]);
  });

  it("shows the bottom quarter, least ordered first, without reordering the input", () => {
    const input = data();
    expect(ids(analyticsView(input, "least-ordered"))).toEqual(["never", "d"]);
    expect(ids(input)).toEqual(["b", "never", "a", "c", "d"]);
  });

  it("is empty with no data", () => {
    expect(analyticsView(undefined, "all")).toEqual([]);
    expect(analyticsView([], "least-ordered")).toEqual([]);
  });
});
