import { describe, it, expect } from "vitest";
import { createSaveAttempts } from "./saveAttempts";

describe("createSaveAttempts", () => {
  it("keeps an attempt current while nothing else happens", () => {
    const attempts = createSaveAttempts();
    const isCurrent = attempts.begin();
    expect(isCurrent()).toBe(true);
  });

  it("drops an attempt once abandoned (dialog closed or reset)", () => {
    const attempts = createSaveAttempts();
    const isCurrent = attempts.begin();
    attempts.abandon();
    expect(isCurrent()).toBe(false);
  });

  it("drops an older attempt when a newer one begins", () => {
    const attempts = createSaveAttempts();
    const first = attempts.begin();
    const second = attempts.begin();
    expect(first()).toBe(false);
    expect(second()).toBe(true);
  });
});
