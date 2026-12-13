import { describe, expect, it } from "vitest";
import {
  GUEST_NAME_MAX,
  ID_MAX,
  ORDER_COMMENTS_MAX,
  orderCreateSchema,
  orderIdsQuerySchema,
} from "./index";

const base = { drinkId: "drink-1", menuId: "menu-1" };

describe("orderCreateSchema", () => {
  it("accepts a minimal order", () => {
    expect(orderCreateSchema.parse(base)).toEqual(base);
  });

  it("trims the guest name and accepts it at the limit", () => {
    expect(orderCreateSchema.parse({ ...base, guestName: "  Alex " }).guestName).toBe("Alex");
    const atLimit = "a".repeat(GUEST_NAME_MAX);
    expect(orderCreateSchema.parse({ ...base, guestName: atLimit }).guestName).toBe(atLimit);
    // Padding does not count against the limit.
    expect(orderCreateSchema.parse({ ...base, guestName: ` ${atLimit} ` }).guestName).toBe(atLimit);
  });

  it("rejects a guest name one over the limit", () => {
    expect(orderCreateSchema.safeParse({ ...base, guestName: "a".repeat(GUEST_NAME_MAX + 1) }).success).toBe(false);
  });

  it("treats a blank guest name as not given", () => {
    expect(orderCreateSchema.parse({ ...base, guestName: "" }).guestName).toBeUndefined();
    expect(orderCreateSchema.parse({ ...base, guestName: "   " }).guestName).toBeUndefined();
  });

  it("caps comments", () => {
    expect(orderCreateSchema.safeParse({ ...base, comments: "c".repeat(ORDER_COMMENTS_MAX) }).success).toBe(true);
    expect(orderCreateSchema.safeParse({ ...base, comments: "c".repeat(ORDER_COMMENTS_MAX + 1) }).success).toBe(false);
  });

  it("bounds drinkId and menuId to 1..64 characters", () => {
    expect(orderCreateSchema.safeParse({ ...base, drinkId: "d".repeat(ID_MAX) }).success).toBe(true);
    expect(orderCreateSchema.safeParse({ ...base, drinkId: "d".repeat(ID_MAX + 1) }).success).toBe(false);
    expect(orderCreateSchema.safeParse({ ...base, drinkId: "" }).success).toBe(false);
    expect(orderCreateSchema.safeParse({ ...base, menuId: "m".repeat(ID_MAX + 1) }).success).toBe(false);
    expect(orderCreateSchema.safeParse({ ...base, menuId: "" }).success).toBe(false);
  });

  it("still rejects unknown keys", () => {
    expect(orderCreateSchema.safeParse({ ...base, status: "served" }).success).toBe(false);
  });
});

describe("orderIdsQuerySchema", () => {
  it("splits, trims and drops empties", () => {
    expect(orderIdsQuerySchema.parse({ ids: " a, b ,,c " }).ids).toEqual(["a", "b", "c"]);
  });

  it("rejects an id over 64 characters and more than 50 ids", () => {
    expect(orderIdsQuerySchema.safeParse({ ids: `ok,${"x".repeat(ID_MAX + 1)}` }).success).toBe(false);
    expect(orderIdsQuerySchema.safeParse({ ids: "x".repeat(ID_MAX) }).success).toBe(true);
    const many = (n: number) => Array.from({ length: n }, (_, i) => `id${i}`).join(",");
    expect(orderIdsQuerySchema.safeParse({ ids: many(50) }).success).toBe(true);
    expect(orderIdsQuerySchema.safeParse({ ids: many(51) }).success).toBe(false);
  });
});
