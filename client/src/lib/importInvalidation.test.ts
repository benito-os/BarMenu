import { describe, expect, it } from "vitest";
import { isStaleAfterImport, queryKeyPrefixesForImport } from "./importInvalidation";

describe("queryKeyPrefixesForImport", () => {
  it("menus refresh the menu list", () => {
    // "/api/menus": useMenus.ts
    expect(queryKeyPrefixesForImport("menus")).toEqual(["/api/menus"]);
  });

  it("drinks refresh Manage Drinks and analytics", () => {
    // "/api/drinks/all": useDrinks.ts (key is [prefix, menuId]); "/api/analytics": useAnalytics.ts
    expect(queryKeyPrefixesForImport("drinks")).toEqual(["/api/drinks/all", "/api/analytics"]);
  });

  it("ingredients refresh the list and drink availability", () => {
    // "/api/ingredients": useIngredients.ts; "/api/drinks/all": useDrinks.ts
    expect(queryKeyPrefixesForImport("ingredients")).toEqual(["/api/ingredients", "/api/drinks/all"]);
  });

  it("orders refresh the queue and analytics", () => {
    // "/api/orders/queue": useOrders.ts; "/api/analytics": useAnalytics.ts
    expect(queryKeyPrefixesForImport("orders")).toEqual(["/api/orders/queue", "/api/analytics"]);
  });
});

describe("isStaleAfterImport", () => {
  it("an ingredients import also refreshes the guest menu", () => {
    const guestMenu = ["/api/menus", "house", "full"];
    expect(isStaleAfterImport("ingredients", guestMenu)).toBe(true);
    expect(isStaleAfterImport("ingredients", ["/api/menus"])).toBe(false);
    expect(isStaleAfterImport("ingredients", ["/api/drinks/all", "m1"])).toBe(true);
    expect(isStaleAfterImport("orders", guestMenu)).toBe(false);
  });
});
