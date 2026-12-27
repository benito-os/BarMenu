import { describe, it, expect } from "vitest";
import { drinkUpdateSchema, type InsertDrink } from "@shared/validation";
import { drinkUpdatePayload } from "./drinkForm";

const opened: InsertDrink = {
  menuId: "m1",
  name: "Martini",
  section: "Classics",
  description: "",
  recipe: "Stir",
  style: "",
  temperature: "",
  baseSpirit: "Gin",
  isMocktail: false,
  canBeMocktail: false,
  isStirred: true,
  isShaken: false,
  isActive: true,
  isOutOfStock: false,
  sortOrder: 3,
  ingredientIds: ["i1"],
};

describe("drinkUpdatePayload", () => {
  it("sends the form's fields and leaves out untouched stock, visibility and order", () => {
    const payload = drinkUpdatePayload({ ...opened, name: "Dry Martini" }, opened);
    const { isActive, isOutOfStock, sortOrder, ...edited } = opened;
    expect(payload).toEqual({ ...edited, name: "Dry Martini" });
    expect(drinkUpdateSchema.safeParse(payload).success).toBe(true);
  });

  it("sends a switch the owner flipped", () => {
    const payload = drinkUpdatePayload({ ...opened, isActive: false, isOutOfStock: true }, opened);
    expect(payload).toMatchObject({ isActive: false, isOutOfStock: true });
  });

  it("sends the new sort order only when the drink moves menus", () => {
    const payload = drinkUpdatePayload({ ...opened, menuId: "m2", sortOrder: 7 }, opened);
    expect(payload).toMatchObject({ menuId: "m2", sortOrder: 7 });
  });

  it("drops anything the form does not hold", () => {
    const withExtras = { ...opened, id: "d1", missingIngredients: [], isMakeable: true };
    const payload = drinkUpdatePayload(withExtras, opened);
    expect(payload).not.toHaveProperty("id");
    expect(payload).not.toHaveProperty("missingIngredients");
    expect(payload).not.toHaveProperty("isMakeable");
  });
});
