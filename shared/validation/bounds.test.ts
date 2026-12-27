import { describe, expect, it } from "vitest";
import {
  drinkCreateSchema,
  drinkReorderSchema,
  drinkUpdateSchema,
  ingredientCreateSchema,
  ingredientUpdateSchema,
  orderDetailsUpdateSchema,
  settingsUpdateSchema,
} from "./index";

const firstMessage = (result: { success: boolean; error?: { issues: { message: string }[] } }) =>
  result.success ? undefined : result.error!.issues[0].message;

const drink = { menuId: "m1", name: "Negroni", section: "Classics" };

describe("ingredient stock levels", () => {
  const ingredient = { name: "Gin", unit: "bottles" };

  it.each([
    ["onHand", "On hand cannot be negative. Enter 0 or more."],
    ["parLevel", "Par level cannot be negative. Enter 0 or more."],
  ])("refuses a negative %s on create and update", (field, message) => {
    expect(firstMessage(ingredientCreateSchema.safeParse({ ...ingredient, [field]: -1 }))).toBe(message);
    expect(firstMessage(ingredientUpdateSchema.safeParse({ [field]: -1 }))).toBe(message);
  });

  it("accepts zero, omitted levels, and refuses fractions", () => {
    expect(ingredientCreateSchema.safeParse({ ...ingredient, onHand: 0, parLevel: 0 }).success).toBe(true);
    expect(ingredientCreateSchema.safeParse(ingredient).success).toBe(true);
    expect(ingredientUpdateSchema.safeParse({ onHand: 1.5 }).success).toBe(false);
  });
});

describe("drink reorder", () => {
  it("refuses a negative sortOrder and accepts zero", () => {
    expect(firstMessage(drinkReorderSchema.safeParse({ drinks: [{ id: "d1", sortOrder: -1 }] }))).toBe(
      "A drink's position cannot be negative. Send a sortOrder of 0 or more.",
    );
    expect(drinkReorderSchema.safeParse({ drinks: [{ id: "d1", sortOrder: 0 }] }).success).toBe(true);
  });
});

describe("drink name", () => {
  const message = "Drink name is required. Type a name for the drink.";

  it.each(["", "   "])("refuses %j on create and update", (name) => {
    expect(firstMessage(drinkCreateSchema.safeParse({ ...drink, name }))).toBe(message);
    expect(firstMessage(drinkUpdateSchema.safeParse({ name }))).toBe(message);
  });

  it("trims the name, and leaves it optional on update", () => {
    expect(drinkCreateSchema.parse({ ...drink, name: "  Negroni " }).name).toBe("Negroni");
    expect(drinkUpdateSchema.parse({ isOutOfStock: true })).toEqual({ isOutOfStock: true });
  });

  // The dashboard's Section list offers "Not Specified", which sends "".
  it("still accepts a drink with no section", () => {
    expect(drinkCreateSchema.safeParse({ ...drink, section: "" }).success).toBe(true);
  });
});

describe("queue warning and urgent times", () => {
  const message = "The warning time cannot be longer than the urgent time. Set the warning time to the urgent time or less.";

  it("refuses warning above urgent when both are sent", () => {
    expect(
      firstMessage(settingsUpdateSchema.safeParse({ waitingWarningMinutes: 6, waitingUrgentMinutes: 5 })),
    ).toBe(message);
  });

  it("accepts warning at or below urgent, or only one of them", () => {
    expect(settingsUpdateSchema.safeParse({ waitingWarningMinutes: 5, waitingUrgentMinutes: 5 }).success).toBe(true);
    expect(settingsUpdateSchema.safeParse({ waitingWarningMinutes: 3, waitingUrgentMinutes: 5 }).success).toBe(true);
    expect(settingsUpdateSchema.safeParse({ waitingWarningMinutes: 60 }).success).toBe(true);
  });
});

describe("order detail edits", () => {
  it.each(["", "   "])("stores %j as no name and no notes", (blank) => {
    expect(orderDetailsUpdateSchema.parse({ guestName: blank, comments: blank })).toEqual({
      guestName: null,
      comments: null,
    });
  });

  it("trims what is typed, keeps null, and leaves absent fields absent", () => {
    expect(orderDetailsUpdateSchema.parse({ guestName: " Sam ", comments: null })).toStrictEqual({
      guestName: "Sam",
      comments: null,
    });
    expect(orderDetailsUpdateSchema.parse({ asMocktail: true })).toStrictEqual({ asMocktail: true });
  });
});

describe("drink position on create and update", () => {
  const message = "A drink's position cannot be negative. Send a sortOrder of 0 or more.";
  const drink = { menuId: "m1", name: "Negroni", section: "Stirred" };

  it("refuses a negative or fractional sortOrder and accepts zero or none", () => {
    for (const result of [
      drinkCreateSchema.safeParse({ ...drink, sortOrder: -1 }),
      drinkUpdateSchema.safeParse({ sortOrder: -1 }),
    ]) {
      expect(result.success ? "" : result.error.issues[0].message).toBe(message);
    }
    expect(drinkUpdateSchema.safeParse({ sortOrder: 1.5 }).success).toBe(false);
    expect(drinkUpdateSchema.safeParse({ sortOrder: 3_000_000_000 }).success).toBe(false);
    expect(drinkUpdateSchema.safeParse({ sortOrder: 0 }).success).toBe(true);
    expect(drinkCreateSchema.safeParse(drink).success).toBe(true);
  });
});
