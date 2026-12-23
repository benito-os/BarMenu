import { describe, expect, it } from "vitest";
import { foreignKeyViolation, isUniqueViolation } from "./errors";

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

describe("foreignKeyViolation", () => {
  const wrapped = (constraint: string) =>
    Object.assign(new Error("Failed query: insert into drink_ingredients ..."), {
      cause: Object.assign(new Error("violates foreign key constraint"), { code: "23503", constraint }),
    });

  it("returns the constraint name from the error or its cause", () => {
    expect(foreignKeyViolation(wrapped("drink_ingredients_ingredient_id_ingredients_id_fk"))).toBe(
      "drink_ingredients_ingredient_id_ingredients_id_fk",
    );
    expect(foreignKeyViolation(wrapped("drinks_menu_id_menus_id_fk").cause)).toBe("drinks_menu_id_menus_id_fk");
  });

  it("is undefined for other errors", () => {
    expect(foreignKeyViolation(Object.assign(new Error("dup"), { code: "23505" }))).toBeUndefined();
    expect(foreignKeyViolation(new Error("connection reset"))).toBeUndefined();
    expect(foreignKeyViolation(null)).toBeUndefined();
  });
});
