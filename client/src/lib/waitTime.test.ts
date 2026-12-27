import { describe, expect, it } from "vitest";
import { waitLabel, waitLevel, waitMinutes } from "./waitTime";

const now = Date.parse("2026-12-27T22:00:00.000Z");
const ago = (ms: number) => new Date(now - ms).toISOString();

describe("waitMinutes", () => {
  it("counts whole minutes, rounding down", () => {
    expect(waitMinutes(ago(0), now)).toBe(0);
    expect(waitMinutes(ago(59_999), now)).toBe(0);
    expect(waitMinutes(ago(60_000), now)).toBe(1);
    expect(waitMinutes(ago(179_999), now)).toBe(2);
    expect(waitMinutes(ago(180_000), now)).toBe(3);
  });

  it("accepts string and Date inputs", () => {
    expect(waitMinutes(ago(300_000), now)).toBe(5);
    expect(waitMinutes(new Date(now - 300_000), now)).toBe(5);
  });

  it("gives 0 for a requestedAt in the future (clock skew)", () => {
    expect(waitMinutes(ago(-1), now)).toBe(0);
    expect(waitMinutes(ago(-600_000), now)).toBe(0);
  });
});

describe("waitLabel", () => {
  it("keeps the label text the queue has always shown", () => {
    expect(waitLabel(0)).toBe("<1m");
    expect(waitLabel(1)).toBe("1m");
    expect(waitLabel(59)).toBe("59m");
    expect(waitLabel(60)).toBe("1h 0m");
    expect(waitLabel(135)).toBe("2h 15m");
  });
});

describe("waitLevel", () => {
  const thresholds = { warning: 3, urgent: 5 };

  it("switches level exactly at each threshold", () => {
    expect(waitLevel(2, thresholds)).toBe("normal");
    expect(waitLevel(3, thresholds)).toBe("warning");
    expect(waitLevel(4, thresholds)).toBe("warning");
    expect(waitLevel(5, thresholds)).toBe("urgent");
    expect(waitLevel(6, thresholds)).toBe("urgent");
  });

  it("lets urgent win when the thresholds are equal or inverted", () => {
    expect(waitLevel(4, { warning: 4, urgent: 4 })).toBe("urgent");
    expect(waitLevel(4, { warning: 6, urgent: 4 })).toBe("urgent");
  });
});
