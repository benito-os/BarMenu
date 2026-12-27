import { describe, expect, it } from "vitest";
import { parseRateLimitInput } from "./rateLimitInput";

describe("parseRateLimitInput", () => {
  it("reads a whole number from 0 to 1000", () => {
    expect(parseRateLimitInput("0")).toBe(0);
    expect(parseRateLimitInput("10")).toBe(10);
    expect(parseRateLimitInput("1000")).toBe(1000);
  });

  it("does not turn an empty box into 0 (no limit)", () => {
    expect(parseRateLimitInput("")).toBeNull();
    expect(parseRateLimitInput("  ")).toBeNull();
  });

  it("rejects anything else", () => {
    for (const text of ["-1", "1001", "1.5", "abc", "1e3"]) {
      expect(parseRateLimitInput(text)).toBeNull();
    }
  });
});
