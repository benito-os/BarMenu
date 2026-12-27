import { describe, expect, it } from "vitest";
import { allSelected, liveSelection } from "./queueSelection";

const queue = [{ id: "a" }, { id: "b" }, { id: "c" }];

describe("liveSelection", () => {
  it("drops ids that are no longer in the queue", () => {
    expect(Array.from(liveSelection(new Set(["a", "gone", "c"]), queue))).toEqual(["a", "c"]);
  });

  it("is empty for an empty queue", () => {
    expect(liveSelection(new Set(["a"]), []).size).toBe(0);
  });

  it("does not change the stored set", () => {
    const stored = new Set(["a", "gone"]);
    liveSelection(stored, queue);
    expect(Array.from(stored)).toEqual(["a", "gone"]);
  });
});

describe("allSelected", () => {
  it("is true only when every live order is selected", () => {
    expect(allSelected(new Set(["a", "b", "c"]), queue)).toBe(true);
    expect(allSelected(new Set(["a", "b"]), queue)).toBe(false);
  });

  it("is not fooled by a stale id making the sizes match", () => {
    expect(allSelected(new Set(["a", "b", "gone"]), queue)).toBe(false);
  });

  it("is false for an empty queue", () => {
    expect(allSelected(new Set(), [])).toBe(false);
  });
});
