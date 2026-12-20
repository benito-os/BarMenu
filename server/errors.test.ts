import { describe, expect, it } from "vitest";
import { isUniqueViolation } from "./errors";

describe("isUniqueViolation", () => {
  // The shape Drizzle throws: its own error, with the driver's error as cause.
  const wrapped = Object.assign(new Error("Failed query: insert into menus ..."), {
    cause: Object.assign(new Error("duplicate key value violates unique constraint"), {
      code: "23505",
      constraint: "menus_slug_unique",
    }),
  });

  it("finds a unique violation on the error or its cause", () => {
    expect(isUniqueViolation(wrapped)).toBe(true);
    expect(isUniqueViolation(wrapped.cause)).toBe(true);
  });

  it("can require a named constraint", () => {
    expect(isUniqueViolation(wrapped, "menus_slug_unique")).toBe(true);
    expect(isUniqueViolation(wrapped, "some_other_unique")).toBe(false);
  });

  it("is false for other database errors and for non-errors", () => {
    expect(isUniqueViolation(Object.assign(new Error("fk"), { code: "23503" }))).toBe(false);
    expect(isUniqueViolation(new Error("connection reset"))).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation("23505")).toBe(false);
  });

  it("does not loop on a self-referencing cause", () => {
    const loop: any = new Error("loop");
    loop.cause = loop;
    expect(isUniqueViolation(loop)).toBe(false);
  });
});
