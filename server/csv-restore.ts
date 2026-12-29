/**
 * Reading an exported CSV back as a restore. Pure functions: no Express,
 * no database.
 *
 * An export carries each row's id. These builders keep it, so that after a
 * wipe the drinks still point at their menus, the orders at their drinks,
 * and importing the same file twice adds nothing. A row with a blank id
 * (the template files) is built exactly as before and is created as new.
 */
import { ORDER_STATUSES, type OrderStatus } from "@shared/orderStatus";
import {
  buildDrinkRow,
  buildIngredientRow,
  buildMenuRow,
  buildOrderRow,
} from "./csv-import";

type Row = Record<string, string>;
type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

// Ids are UUIDs in practice; older rows and seeds may use short slugs.
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** The id cell: absent when blank, refused when it is not id-shaped. */
export function readRowId(value: string | undefined, column = "id"): Parsed<string | undefined> {
  const cell = (value ?? "").trim();
  if (cell === "") return { ok: true, value: undefined };
  if (!ID_PATTERN.test(cell)) {
    return { ok: false, error: `${column} is not a valid id. Leave it blank to create a new row` };
  }
  return { ok: true, value: cell };
}

/** A date cell: absent when blank. Accepts ISO 8601 and the long form older exports wrote. */
export function readDate(value: string | undefined, column: string): Parsed<Date | undefined> {
  const cell = (value ?? "").trim();
  if (cell === "") return { ok: true, value: undefined };
  // "... GMT+0000 (Coordinated Universal Time)": drop the bracketed name.
  const date = new Date(cell.replace(/\s*\([^)]*\)\s*$/, ""));
  if (Number.isNaN(date.getTime())) {
    return { ok: false, error: `${column} must be a date like 2026-12-23T20:00:00Z, not "${value}"` };
  }
  return { ok: true, value: date };
}

/** A cell of ids separated by "|". */
export function readIdList(value: string | undefined, column = "ingredientIds"): Parsed<string[]> {
  const ids: string[] = [];
  for (const part of (value ?? "").split("|")) {
    const id = part.trim();
    if (id === "") continue;
    if (!ID_PATTERN.test(id)) {
      return { ok: false, error: `${column} must be ids separated by |` };
    }
    if (!ids.includes(id)) ids.push(id);
  }
  return { ok: true, value: ids };
}

/** Undo the apostrophe the orders export puts before text a spreadsheet would run. */
export function undoNeutraliseFormula(value: string): string {
  return /^'[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

/** Add `id` (and `createdAt` when the file has one) to what the plain builder returns. */
function withIdentity<T extends object>(obj: Row, built: T | string) {
  if (typeof built === "string") return built;
  const id = readRowId(obj.id);
  if (!id.ok) return id.error;
  const createdAt = readDate(obj.createdAt, "createdAt");
  if (!createdAt.ok) return createdAt.error;
  return {
    ...built,
    ...(id.value ? { id: id.value } : {}),
    ...(id.value && createdAt.value ? { createdAt: createdAt.value } : {}),
  } as T & { id?: string; createdAt?: Date };
}

export function restoreMenuRow(obj: Row) {
  return withIdentity(obj, buildMenuRow(obj));
}

export function restoreIngredientRow(obj: Row) {
  return withIdentity(obj, buildIngredientRow(obj));
}

export function restoreDrinkRow(obj: Row) {
  const built = buildDrinkRow(obj);
  if (typeof built === "string") return built;
  const id = readRowId(obj.id);
  if (!id.ok) return id.error;
  const ingredientIds = readIdList(obj.ingredientIds);
  if (!ingredientIds.ok) return ingredientIds.error;
  return { ...built, ...(id.value ? { id: id.value } : {}), ingredientIds: ingredientIds.value };
}

export type RestoredOrder = {
  id: string;
  drinkId: string;
  menuId: string;
  guestName: string | null;
  comments: string | null;
  asMocktail: boolean;
  status: OrderStatus;
  requestedAt: Date;
  completedAt: Date | null;
  clearedAt: Date | null;
};

/**
 * A row with an id is history being put back: status and times are kept and
 * the stock checks a new order goes through do not apply. A row without an
 * id is a new order, as before.
 */
export function restoreOrderRow(obj: Row) {
  const built = buildOrderRow({
    ...obj,
    guestName: undoNeutraliseFormula(obj.guestName ?? ""),
    comments: undoNeutraliseFormula(obj.comments ?? ""),
  });
  if (typeof built === "string") return built;
  const id = readRowId(obj.id);
  if (!id.ok) return id.error;
  if (!id.value) return built;

  const status = (obj.status ?? "").trim() || "requested";
  if (!(ORDER_STATUSES as readonly string[]).includes(status)) {
    return `status must be one of ${ORDER_STATUSES.join(", ")}, not "${obj.status}"`;
  }
  const requestedAt = readDate(obj.requestedAt, "requestedAt");
  if (!requestedAt.ok) return requestedAt.error;
  if (!requestedAt.value) return "requestedAt is required for a row with an id. Clear the id to place it as a new order";
  const completedAt = readDate(obj.completedAt, "completedAt");
  if (!completedAt.ok) return completedAt.error;
  // Absent from exports made before the column existed: read as not cleared.
  const clearedAt = readDate(obj.clearedAt, "clearedAt");
  if (!clearedAt.ok) return clearedAt.error;

  const restored: RestoredOrder = {
    id: id.value,
    drinkId: built.drinkId,
    menuId: built.menuId,
    guestName: built.guestName ?? null,
    comments: built.comments ?? null,
    asMocktail: built.asMocktail ?? false,
    status: status as OrderStatus,
    requestedAt: requestedAt.value,
    completedAt: completedAt.value ?? null,
    clearedAt: clearedAt.value ?? null,
  };
  return restored;
}
