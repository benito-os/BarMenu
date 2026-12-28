import { describe, expect, it } from "vitest";
import { StorageError } from "./errors";
import {
  buildDrinkRow,
  buildIngredientRow,
  buildMenuRow,
  buildOrderRow,
  parseBool,
  parseWholeNumber,
  rowSaveError,
} from "./csv-import";

describe("parseBool", () => {
  it("accepts the spellings a spreadsheet or a person produces, in any case", () => {
    for (const yes of ["true", "TRUE", "True", " yes ", "Y", "1", "t"]) {
      expect(parseBool(yes, false, "isActive")).toEqual({ ok: true, value: true });
    }
    for (const no of ["false", "FALSE", "False", "no", "N", "0", "f"]) {
      expect(parseBool(no, true, "isActive")).toEqual({ ok: true, value: false });
    }
  });

  it("uses the fallback for a blank or missing cell", () => {
    expect(parseBool("", true, "isActive")).toEqual({ ok: true, value: true });
    expect(parseBool("  ", false, "isActive")).toEqual({ ok: true, value: false });
    expect(parseBool(undefined, true, "isActive")).toEqual({ ok: true, value: true });
  });

  it("refuses anything else and names the column", () => {
    expect(parseBool("maybe", false, "isActive")).toEqual({
      ok: false,
      error: 'isActive must be true or false, not "maybe"',
    });
    expect(parseBool("2", false, "isShaken").ok).toBe(false);
  });
});

describe("parseWholeNumber", () => {
  it("reads whole numbers and uses the fallback for blank", () => {
    expect(parseWholeNumber("12", 0, "onHand")).toEqual({ ok: true, value: 12 });
    expect(parseWholeNumber(" 0 ", 5, "onHand")).toEqual({ ok: true, value: 0 });
    expect(parseWholeNumber("", 0, "onHand")).toEqual({ ok: true, value: 0 });
    expect(parseWholeNumber(undefined, 3, "sortOrder")).toEqual({ ok: true, value: 3 });
  });

  it("refuses words, units and fractions instead of guessing", () => {
    for (const bad of ["twelve", "5 bottles", "2.5", "1e3", "0x10", "--1"]) {
      const result = parseWholeNumber(bad, 0, "onHand");
      expect(result).toEqual({ ok: false, error: `onHand must be a whole number, not "${bad}"` });
    }
  });

  it("refuses negatives unless allowed, and numbers the database cannot hold", () => {
    expect(parseWholeNumber("-3", 0, "onHand")).toEqual({ ok: false, error: "onHand cannot be negative" });
    expect(parseWholeNumber("-3", 0, "sortOrder", { allowNegative: true })).toEqual({ ok: true, value: -3 });
    expect(parseWholeNumber("3000000000", 0, "onHand")).toEqual({ ok: false, error: "onHand is too large" });
    expect(parseWholeNumber("2147483647", 0, "onHand")).toEqual({ ok: true, value: 2147483647 });
  });
});

describe("buildMenuRow", () => {
  it("builds a menu; TRUE from a spreadsheet means active", () => {
    expect(buildMenuRow({ slug: "fall", name: "Fall", isActive: "TRUE", sections: "Stirred| Shaken |" })).toMatchObject({
      slug: "fall",
      name: "Fall",
      isActive: true,
      description: null,
      sections: ["Stirred", "Shaken"],
    });
  });

  it("leaves a menu hidden when isActive is blank", () => {
    expect(buildMenuRow({ slug: "fall", name: "Fall" })).toMatchObject({ isActive: false, sections: [] });
  });

  it("applies the same slug rules as the menu form", () => {
    expect(buildMenuRow({ slug: "summer/2026", name: "Summer" })).toMatch(/Slug cannot contain/);
    expect(buildMenuRow({ slug: "a".repeat(81), name: "Long" })).toMatch(/80 characters/);
  });

  it("reports missing cells and bad flags", () => {
    expect(buildMenuRow({ slug: "", name: "Fall" })).toBe("slug and name are required");
    expect(buildMenuRow({ slug: "fall", name: "Fall", isActive: "sometimes" })).toMatch(/isActive must be true or false/);
  });
});

describe("buildDrinkRow", () => {
  const base = { menuId: "m1", name: "Martini", section: "Stirred" };

  it("FALSE from a spreadsheet hides the drink (it used to import as shown)", () => {
    expect(buildDrinkRow({ ...base, isActive: "FALSE" })).toMatchObject({ isActive: false });
  });

  it("keeps the defaults for blank cells: shown, everything else off, sort order 0", () => {
    expect(buildDrinkRow(base)).toMatchObject({
      isActive: true,
      isOutOfStock: false,
      isMocktail: false,
      canBeMocktail: false,
      isStirred: false,
      isShaken: false,
      sortOrder: 0,
      recipe: null,
    });
  });

  it("reports a bad flag or sort order by column", () => {
    expect(buildDrinkRow({ ...base, isShaken: "x" })).toBe('isShaken must be true or false, not "x"');
    expect(buildDrinkRow({ ...base, sortOrder: "first" })).toBe('sortOrder must be a whole number, not "first"');
    expect(buildDrinkRow({ ...base, name: "" })).toBe("menuId, name, and section are required");
  });
});

describe("buildIngredientRow", () => {
  it("builds an ingredient", () => {
    expect(buildIngredientRow({ name: "Campari", unit: "bottles", onHand: "2", parLevel: "1", isActive: "yes" })).toEqual({
      name: "Campari",
      category: null,
      unit: "bottles",
      onHand: 2,
      parLevel: 1,
      isActive: true,
    });
  });

  it("refuses stock that is not a whole, non-negative number", () => {
    expect(buildIngredientRow({ name: "Campari", unit: "bottles", onHand: "5 bottles" })).toMatch(/onHand must be a whole number/);
    expect(buildIngredientRow({ name: "Campari", unit: "bottles", parLevel: "-1" })).toBe("parLevel cannot be negative");
  });
});

describe("buildOrderRow", () => {
  it("applies the guest-text limits the order form has", () => {
    expect(buildOrderRow({ drinkId: "d1", menuId: "m1", guestName: "n".repeat(81) })).toMatch(/80 characters/);
    expect(buildOrderRow({ drinkId: "d1", menuId: "m1", comments: "c".repeat(501) })).toMatch(/500 characters/);
  });

  it("builds an order, leaving out blank name and notes", () => {
    expect(buildOrderRow({ drinkId: "d1", menuId: "m1", guestName: "", comments: "", asMocktail: "TRUE" })).toEqual({
      drinkId: "d1",
      menuId: "m1",
      asMocktail: true,
    });
  });
});

describe("rowSaveError", () => {
  const dbError = (code: string) =>
    Object.assign(new Error('Failed query: insert into "drinks" (...) values ($1, $2)\nparams: m-secret,Martini'), {
      cause: Object.assign(new Error("db"), { code }),
    });

  it("never returns the query text or the row's values", () => {
    for (const code of ["23505", "23503", "22003", "XX000"]) {
      const message = rowSaveError(dbError(code));
      expect(message).not.toMatch(/insert into|params|m-secret/);
    }
  });

  it("says what to do for the cases that happen", () => {
    expect(rowSaveError(dbError("23503"))).toMatch(/does not exist.*import menus and ingredients before drinks/);
    expect(rowSaveError(dbError("23505"))).toMatch(/already exists/);
    expect(rowSaveError(new Error("anything"))).toBe("could not be saved");
  });

  it("turns the form's missing-menu and missing-ingredient refusals into the import's sentence", () => {
    for (const code of ["MENU_NOT_FOUND", "INGREDIENT_NOT_FOUND"]) {
      const refusal = new StorageError("That menu no longer exists. Reload the page and choose a menu.", { status: 400, code: code as "MENU_NOT_FOUND" });
      expect(rowSaveError(refusal)).toMatch(/import menus and ingredients before drinks/);
    }
  });

  it("names the column when a row asks for a mocktail the drink does not offer", () => {
    const refusal = new StorageError("form wording", { status: 400, code: "MOCKTAIL_NOT_OFFERED" });
    expect(rowSaveError(refusal)).toBe("this drink has no mocktail version. Set asMocktail to false");
  });

  it("passes through a storage refusal, which is already a sentence", () => {
    const refusal = new StorageError("Drink is out of stock", { status: 400, code: "DRINK_OUT_OF_STOCK" });
    expect(rowSaveError(refusal)).toBe("Drink is out of stock");
  });
});
