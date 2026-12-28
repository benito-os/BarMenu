/**
 * Turning one CSV row into something that can be saved, for the four
 * /api/import/* endpoints. Pure functions: no Express, no database.
 *
 * Each builder returns the data to save, or a sentence saying what is wrong
 * with the row. Every row goes through the same Zod schema as the matching
 * form in the dashboard, so the import cannot save something the form would
 * refuse (a slug with "/" in it, a 600-character guest name).
 */
import type { z } from "zod";
import {
  drinkCreateSchema,
  ingredientCreateSchema,
  menuCreateSchema,
  orderCreateSchema,
} from "@shared/validation";
import { isStorageError } from "./errors";

type Row = Record<string, string>;
type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const TRUE_WORDS = new Set(["true", "t", "yes", "y", "1"]);
const FALSE_WORDS = new Set(["false", "f", "no", "n", "0"]);

/**
 * Read a yes/no cell. Spreadsheets rewrite `true` as `TRUE`, and people type
 * yes/no or 1/0, so all of those are accepted in any letter case. A blank
 * cell takes `fallback`. Anything else is an error rather than a silent
 * guess: `isActive = FALSE` used to import as an ACTIVE drink.
 */
export function parseBool(value: string | undefined, fallback: boolean, column: string): Parsed<boolean> {
  const cell = (value ?? "").trim().toLowerCase();
  if (cell === "") return { ok: true, value: fallback };
  if (TRUE_WORDS.has(cell)) return { ok: true, value: true };
  if (FALSE_WORDS.has(cell)) return { ok: true, value: false };
  return { ok: false, error: `${column} must be true or false, not "${value}"` };
}

const INT32_MAX = 2_147_483_647;

/**
 * Read a whole-number cell. Blank takes `fallback`. "twelve", "5 bottles"
 * and "2.5" are errors: parseInt used to turn them into 0, 5 and 2 without
 * saying so.
 */
export function parseWholeNumber(
  value: string | undefined,
  fallback: number,
  column: string,
  options: { allowNegative?: boolean } = {},
): Parsed<number> {
  const cell = (value ?? "").trim();
  if (cell === "") return { ok: true, value: fallback };
  if (!/^-?\d+$/.test(cell)) {
    return { ok: false, error: `${column} must be a whole number, not "${value}"` };
  }
  const number = Number(cell);
  if (!options.allowNegative && number < 0) {
    return { ok: false, error: `${column} cannot be negative` };
  }
  if (Math.abs(number) > INT32_MAX) {
    return { ok: false, error: `${column} is too large` };
  }
  return { ok: true, value: number };
}

const blankToNull = (value: string | undefined) => (value && value.trim() !== "" ? value : null);

/** Run the row through the form's schema; return its data or the first problem as a sentence. */
function check<S extends z.ZodTypeAny>(schema: S, candidate: unknown): z.infer<S> | string {
  const result = schema.safeParse(candidate);
  if (result.success) return result.data;
  const issue = result.error.issues[0];
  const field = issue.path.join(".");
  // Messages written for the forms already name the field ("Slug cannot
  // contain ..."); Zod's generic ones ("Required") need it added.
  return field && !issue.message.toLowerCase().includes(field.toLowerCase())
    ? `${field}: ${issue.message}`
    : issue.message;
}

export function buildMenuRow(obj: Row) {
  if (!obj.slug || !obj.name) return "slug and name are required";
  // A blank isActive leaves the menu hidden, as before.
  const isActive = parseBool(obj.isActive, false, "isActive");
  if (!isActive.ok) return isActive.error;
  return check(menuCreateSchema, {
    slug: obj.slug,
    name: obj.name,
    description: blankToNull(obj.description),
    isActive: isActive.value,
    heroImageUrl: blankToNull(obj.heroImageUrl),
    backgroundColor: blankToNull(obj.backgroundColor),
    accentColor: blankToNull(obj.accentColor),
    sectionHeaderColor: blankToNull(obj.sectionHeaderColor),
    menuTitleColor: blankToNull(obj.menuTitleColor),
    typography: blankToNull(obj.typography),
    sections: obj.sections ? obj.sections.split("|").map((s) => s.trim()).filter(Boolean) : [],
  });
}

export function buildDrinkRow(obj: Row) {
  if (!obj.menuId || !obj.name || !obj.section) {
    return "menuId, name, and section are required";
  }
  const flags: Record<string, boolean> = {};
  // Blank cells keep the old defaults: shown (isActive true), everything else off.
  for (const [column, fallback] of [
    ["isMocktail", false],
    ["canBeMocktail", false],
    ["isStirred", false],
    ["isShaken", false],
    ["isActive", true],
    ["isOutOfStock", false],
  ] as const) {
    const parsed = parseBool(obj[column], fallback, column);
    if (!parsed.ok) return parsed.error;
    flags[column] = parsed.value;
  }
  const sortOrder = parseWholeNumber(obj.sortOrder, 0, "sortOrder", { allowNegative: true });
  if (!sortOrder.ok) return sortOrder.error;
  return check(drinkCreateSchema, {
    menuId: obj.menuId,
    name: obj.name,
    section: obj.section,
    description: blankToNull(obj.description),
    recipe: blankToNull(obj.recipe),
    style: blankToNull(obj.style),
    temperature: blankToNull(obj.temperature),
    baseSpirit: blankToNull(obj.baseSpirit),
    ...flags,
    sortOrder: sortOrder.value,
  });
}

export function buildIngredientRow(obj: Row) {
  if (!obj.name || !obj.unit) return "name and unit are required";
  const onHand = parseWholeNumber(obj.onHand, 0, "onHand");
  if (!onHand.ok) return onHand.error;
  const parLevel = parseWholeNumber(obj.parLevel, 0, "parLevel");
  if (!parLevel.ok) return parLevel.error;
  const isActive = parseBool(obj.isActive, true, "isActive");
  if (!isActive.ok) return isActive.error;
  return check(ingredientCreateSchema, {
    name: obj.name,
    category: blankToNull(obj.category),
    unit: obj.unit,
    onHand: onHand.value,
    parLevel: parLevel.value,
    isActive: isActive.value,
  });
}

export function buildOrderRow(obj: Row) {
  if (!obj.drinkId || !obj.menuId) return "drinkId and menuId are required";
  const asMocktail = parseBool(obj.asMocktail, false, "asMocktail");
  if (!asMocktail.ok) return asMocktail.error;
  return check(orderCreateSchema, {
    drinkId: obj.drinkId,
    menuId: obj.menuId,
    ...(obj.guestName ? { guestName: obj.guestName } : {}),
    ...(obj.comments ? { comments: obj.comments } : {}),
    asMocktail: asMocktail.value,
  });
}

/**
 * What to tell the owner when the database refuses a row. The raw error from
 * the query layer contains the SQL and every value in the row, which is
 * neither readable nor something to send back; map the cases that happen in
 * practice and fall back to a plain sentence.
 */
const MISSING_REFERENCE =
  "refers to a menu, drink or ingredient that does not exist. Check the id columns; import menus and ingredients before drinks, and drinks before orders";

export function rowSaveError(error: unknown): string {
  // The form's wording ("Reload the page and choose a menu") does not fit a
  // file: for a missing menu or ingredient, say which file to import first.
  if (isStorageError(error)) {
    const code = error.options.code;
    if (code === "MOCKTAIL_NOT_OFFERED") return "this drink has no mocktail version. Set asMocktail to false";
    return code === "MENU_NOT_FOUND" || code === "INGREDIENT_NOT_FOUND" ? MISSING_REFERENCE : error.message;
  }
  let current: unknown = error;
  for (let depth = 0; depth < 3 && current && typeof current === "object"; depth++) {
    const { code, cause } = current as { code?: unknown; cause?: unknown };
    if (code === "23505") return "already exists (a row with the same unique value is in the database)";
    if (code === "23503") {
      return MISSING_REFERENCE;
    }
    if (code === "22003") return "a number in this row is too large";
    current = cause;
  }
  return "could not be saved";
}
