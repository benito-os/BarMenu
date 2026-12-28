import { describe, expect, it } from "vitest";
import { availabilityQueryPrefixes, isAvailabilityQuery } from "./availability";
import { guestMenuQueryOptions } from "./guestMenu";

describe("isAvailabilityQuery", () => {
  it("covers the Drinks and Recipes pages", () => {
    // Both use ["/api/drinks/all", menuId]: useDrinks.ts, recipes.tsx
    expect(isAvailabilityQuery(["/api/drinks/all", "menu-1"])).toBe(true);
    expect(availabilityQueryPrefixes()).toContain("/api/drinks/all");
  });

  it("covers the guest menu", () => {
    expect(isAvailabilityQuery(guestMenuQueryOptions("house").queryKey)).toBe(true);
  });

  it("leaves queries without availability alone", () => {
    expect(isAvailabilityQuery(["/api/menus"])).toBe(false);
    expect(isAvailabilityQuery(["/api/ingredients"])).toBe(false);
    expect(isAvailabilityQuery(["/api/orders/queue"])).toBe(false);
  });
});
