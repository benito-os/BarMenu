import type { InsertDrink } from "@shared/validation";

/** The drink as it was when the edit dialog opened. */
type OpenedDrink = Pick<InsertDrink, "menuId" | "isActive" | "isOutOfStock">;

/**
 * Build the PATCH body for the edit-drink dialog.
 *
 * The form holds a copy taken when the dialog opened, and the drink can change
 * behind it (an 86 from the queue on another device). So only the form's own
 * fields are sent, and:
 * - isActive / isOutOfStock only if the owner flipped that switch;
 * - sortOrder only on a move to another menu (the form has no input for it,
 *   picking a menu sets it).
 */
export function drinkUpdatePayload(
  values: InsertDrink,
  opened: OpenedDrink,
): Partial<InsertDrink> {
  const payload: Partial<InsertDrink> = {
    menuId: values.menuId,
    name: values.name,
    section: values.section,
    description: values.description,
    recipe: values.recipe,
    style: values.style,
    temperature: values.temperature,
    baseSpirit: values.baseSpirit,
    isMocktail: values.isMocktail,
    canBeMocktail: values.canBeMocktail,
    isStirred: values.isStirred,
    isShaken: values.isShaken,
    ingredientIds: values.ingredientIds,
  };
  if (values.isActive !== opened.isActive) payload.isActive = values.isActive;
  if (values.isOutOfStock !== opened.isOutOfStock) payload.isOutOfStock = values.isOutOfStock;
  if (values.menuId !== opened.menuId) payload.sortOrder = values.sortOrder;
  return payload;
}
