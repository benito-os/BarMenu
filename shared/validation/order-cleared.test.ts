// clearedAt is the owner's to set, by clearing served orders. A guest's
// order request must not be able to carry it.
import { describe, expect, it } from "vitest";
import { insertOrderSchema } from "../schema";
import { orderCreateSchema } from "./index";

describe("clearedAt on a new order", () => {
  const order = { drinkId: "d1", menuId: "m1" };

  it("is not part of what an order can be created with", () => {
    expect(insertOrderSchema.parse({ ...order, clearedAt: new Date() })).not.toHaveProperty("clearedAt");
  });

  it("never comes through from an order request", () => {
    const parsed = orderCreateSchema.safeParse({ ...order, clearedAt: "2026-12-29T00:00:00.000Z" });
    // Refused or dropped, depending on how strict the schema is; never kept.
    if (parsed.success) expect(parsed.data).not.toHaveProperty("clearedAt");
  });
});
