/**
 * What an anonymous guest gets from endpoints the owner's dashboard also
 * uses. Pure functions.
 *
 * The guest pages never show a recipe, an ingredient id or the order rate
 * limit, but the public responses carried them: anyone could read every
 * recipe with one request, and read the exact rate-limit threshold to stay
 * under. A signed-in owner still receives everything.
 *
 * `missingIngredients` stays: the guest menu shows "Missing: ..." under a
 * drink that cannot be made.
 */

const GUEST_HIDDEN_DRINK_FIELDS = ["recipe", "ingredientIds"] as const;

export function publicDrink<T extends object>(drink: T): Omit<T, (typeof GUEST_HIDDEN_DRINK_FIELDS)[number]> {
  const copy = { ...drink } as Record<string, unknown>;
  for (const field of GUEST_HIDDEN_DRINK_FIELDS) delete copy[field];
  return copy as Omit<T, (typeof GUEST_HIDDEN_DRINK_FIELDS)[number]>;
}

/** Settings the guest pages use: branding, fonts and QR style. */
const GUEST_SETTINGS_FIELDS = [
  "id",
  "brandingLogoUrl",
  "welcomeMessage",
  "headlineFont",
  "bodyFont",
  "qrDotStyle",
  "qrEyeStyle",
] as const;

export function publicSettings<T extends object>(settings: T): Partial<T> {
  const source = settings as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const field of GUEST_SETTINGS_FIELDS) {
    if (field in source) result[field] = source[field];
  }
  return result as Partial<T>;
}
