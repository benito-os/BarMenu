import type { InsertIngredient } from "@shared/validation";

/** The fields the edit-ingredient dialog holds. */
export interface IngredientFormValues {
  name: string;
  category: string;
  unit: string;
  onHand: number;
  parLevel: number;
}

/**
 * Build the PATCH body for the edit-ingredient dialog.
 *
 * The form holds a copy taken when the dialog opened, and stock can change
 * behind it (the +/- buttons, another device). So onHand and parLevel are sent
 * only if the owner changed them in the dialog.
 */
export function ingredientUpdatePayload(
  values: IngredientFormValues,
  opened: IngredientFormValues,
): Partial<InsertIngredient> {
  const payload: Partial<InsertIngredient> = {
    name: values.name,
    category: values.category || null,
    unit: values.unit,
  };
  if (values.onHand !== opened.onHand) payload.onHand = values.onHand;
  if (values.parLevel !== opened.parLevel) payload.parLevel = values.parLevel;
  return payload;
}
