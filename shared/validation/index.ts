import { createSelectSchema } from "drizzle-zod";
import { z } from "zod";
import {
  drinks,
  drinkIngredients,
  ingredients,
  insertDrinkSchema,
  insertIngredientSchema,
  insertMenuSchema,
  insertOrderSchema,
  menus,
  orders,
} from "../schema";

export const menuSchema = createSelectSchema(menus);
export const drinkSchema = createSelectSchema(drinks);
export const ingredientSchema = createSelectSchema(ingredients);
export const orderSchema = createSelectSchema(orders);

// The slug is the last part of the menu's address (/menu/<slug>). Only what
// would make the menu unreachable is refused: an empty slug, or one holding
// "/", "?" or "#", which the browser reads as path, query or fragment.
// Spaces and capitals still work, so existing menus are not affected.
export const menuSlugField = z
  .string()
  .trim()
  .min(1, "Slug is required. It is the last part of the menu's address.")
  .max(80, "Slug must be 80 characters or fewer")
  .regex(/^[^/?#]+$/, 'Slug cannot contain "/", "?" or "#". Use letters, numbers and hyphens.');

const menuFields = insertMenuSchema.extend({
  slug: menuSlugField,
  name: z.string().trim().min(1, "Menu name is required"),
});

export const menuCreateSchema = menuFields.strict();
export const menuUpdateSchema = menuFields
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one menu field must be provided",
  });

const NEGATIVE_POSITION = "A drink's position cannot be negative. Send a sortOrder of 0 or more.";
const drinkPosition = z.number().int().min(0, NEGATIVE_POSITION);

// A blank section is allowed: the dashboard offers it as "Not Specified".
const baseDrinkCreateSchema = insertDrinkSchema
  .extend({
    name: z.string().trim().min(1, "Drink name is required. Type a name for the drink."),
    sortOrder: drinkPosition.max(2_147_483_647).optional(),
  })
  .strict();
export const drinkCreateSchema = baseDrinkCreateSchema.extend({
  ingredientIds: z.array(z.string().min(1)).optional(),
});
export const drinkUpdateSchema = baseDrinkCreateSchema
  .partial()
  .strict()
  .extend({
    ingredientIds: z.array(z.string().min(1)).optional(),
  })
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one drink field must be provided",
  });

const stockLevel = (message: string) => z.number().int().min(0, message).max(2_147_483_647).optional();

export const ingredientCreateSchema = insertIngredientSchema
  .extend({
    onHand: stockLevel("On hand cannot be negative. Enter 0 or more."),
    parLevel: stockLevel("Par level cannot be negative. Enter 0 or more."),
  })
  .strict();
export const ingredientUpdateSchema = ingredientCreateSchema
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one ingredient field must be provided",
  });

export const drinkReorderSchema = z.object({
  drinks: z
    .array(
      z.object({
        id: z.string().min(1, "id is required"),
        sortOrder: drinkPosition,
      }),
    )
    .nonempty("At least one drink reorder entry is required"),
});

export const drinkBulkDeleteSchema = z.object({
  drinkIds: z.array(z.string().min(1)).nonempty("drinkIds is required"),
});

export const drinkBulkUpdateSchema = z.object({
  drinkIds: z.array(z.string().min(1)).nonempty("drinkIds is required"),
  isActive: z.boolean(),
});

export const drinkIngredientSchema = createSelectSchema(drinkIngredients);

// Caps on what a guest can send to the public POST /api/orders. They match
// the maxLength on the guest order form (menu-detail.tsx) and the limits the
// bartender's edit form already enforces (orderDetailsUpdateSchema).
export const GUEST_NAME_MAX = 80;
export const ORDER_COMMENTS_MAX = 500;
export const ID_MAX = 64;

// Ids are UUIDs (36 chars); the ceiling stops arbitrarily long strings from
// reaching the database on public endpoints without assuming a format.
const idString = z.string().min(1).max(ID_MAX);

export const orderCreateSchema = insertOrderSchema
  .extend({
    drinkId: idString,
    menuId: idString,
    // Trimmed; a blank name is treated as "no name given".
    guestName: z
      .string()
      .trim()
      .max(GUEST_NAME_MAX, `Name must be ${GUEST_NAME_MAX} characters or fewer`)
      .transform((value) => (value === "" ? undefined : value))
      .optional(),
    comments: z
      .string()
      .max(ORDER_COMMENTS_MAX, `Notes must be ${ORDER_COMMENTS_MAX} characters or fewer`)
      .optional(),
    asMocktail: z.boolean().optional(),
  })
  .strict();

export const orderStatusUpdateSchema = z.object({
  status: z.enum(["requested", "in_progress", "served", "cancelled"]),
});

// Trimmed; a blank value clears the field, as when the order was placed
// without it.
const clearableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => (value === "" ? null : value))
    .nullable();

// Edit guest-facing details on a pre-served order. Each field is optional;
// at least one must be present (refined below).
export const orderDetailsUpdateSchema = z
  .object({
    guestName: clearableText(GUEST_NAME_MAX),
    comments: clearableText(ORDER_COMMENTS_MAX),
    asMocktail: z.boolean(),
  })
  .partial()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one detail field must be provided",
  });

// Cap matches the client-side trackedOrders cap (10) with headroom; guards
// against abusively long ids lists on the public endpoint.
export const orderIdsQuerySchema = z.object({
  ids: z
    .string()
    .min(1, "ids is required")
    .transform((value) =>
      value
        .split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    )
    .pipe(z.array(idString).min(1).max(50, "too many ids")),
});

export const orderBatchUpdateSchema = z.object({
  orderIds: z.array(z.string().min(1)).nonempty("orderIds is required"),
  status: z.enum(["in_progress", "served"]),
});

export const settingsUpdateSchema = z
  .object({
    waitingWarningMinutes: z.number().int().min(1),
    waitingUrgentMinutes: z.number().int().min(1),
    brandingLogoUrl: z.string().nullable(),
    welcomeMessage: z.string().nullable(),
    headlineFont: z.string().min(1),
    bodyFont: z.string().min(1),
    qrDotStyle: z.string().min(1),
    qrEyeStyle: z.string().min(1),
    // 0 disables the per-IP guest order rate limit entirely; otherwise
    // caps at this many orders per IP per rolling hour. Capped at 1000
    // so a typo can't accidentally disable rate limiting via a huge
    // value (anything that large is effectively unlimited anyway).
    orderRateLimitPerHour: z.number().int().min(0).max(1000),
  })
  .partial()
  .strict()
  .refine((data) => Object.keys(data).length > 0, {
    message: "At least one setting field must be provided",
  })
  .refine(
    ({ waitingWarningMinutes: warning, waitingUrgentMinutes: urgent }) =>
      warning === undefined || urgent === undefined || warning <= urgent,
    {
      path: ["waitingWarningMinutes"],
      message:
        "The warning time cannot be longer than the urgent time. Set the warning time to the urgent time or less.",
    },
  );

export const csvImportSchema = z.object({
  csv: z
    .string()
    .min(1, "csv is required")
    .max(2_000_000, "csv payload exceeds 2MB limit"),
});

export const menuSlugSchema = z.object({
  slug: z.string().min(1, "slug is required"),
});

export const menuIdQuerySchema = z.object({
  menuId: z.string().min(1, "menuId query parameter is required"),
});

export const idParamsSchema = z.object({
  id: z.string().min(1, "id is required"),
});

export const drinkIdParamsSchema = idParamsSchema;

export const analyticsQuerySchema = z.object({
  menuId: z.string().min(1).optional(),
});

export const drinkAnalyticsSchema = z.object({
  id: z.string(),
  name: z.string(),
  section: z.string(),
  menuId: z.string(),
  orderCount: z.number(),
  isNeverMade: z.boolean(),
});

export const drinkAvailabilitySchema = drinkSchema.extend({
  ingredientIds: z.array(z.string()),
  missingIngredients: z.array(z.string()),
  isMakeable: z.boolean(),
});

export const orderWithDrinkSchema = orderSchema
  .omit({
    guestName: true,
  })
  .extend({
    guestName: z.string().nullable(),
    drinkName: z.string(),
    drinkSection: z.string(),
    drinkRecipe: z.string(),
    drinkDescription: z.string(),
    drinkStyle: z.string(),
    drinkBaseSpirit: z.string(),
    drinkTemperature: z.string(),
    drinkIsMocktail: z.boolean(),
    drinkCanBeMocktail: z.boolean(),
    drinkIsStirred: z.boolean(),
    drinkIsShaken: z.boolean(),
    drinkIsOutOfStock: z.boolean(),
  });

export type Menu = z.infer<typeof menuSchema>;
export type Drink = z.infer<typeof drinkSchema>;
export type Ingredient = z.infer<typeof ingredientSchema>;
export type Order = z.infer<typeof orderSchema>;
export type InsertMenu = z.infer<typeof menuCreateSchema>;
export type InsertDrink = z.infer<typeof drinkCreateSchema>;
export type InsertIngredient = z.infer<typeof ingredientCreateSchema>;
export type InsertOrder = z.infer<typeof orderCreateSchema>;
export type DrinkReorderRequest = z.infer<typeof drinkReorderSchema>;
export type DrinkBulkUpdateRequest = z.infer<typeof drinkBulkUpdateSchema>;
export type OrderWithDrink = z.infer<typeof orderWithDrinkSchema>;
export type DrinkAnalytics = z.infer<typeof drinkAnalyticsSchema>;
export type DrinkAvailability = z.infer<typeof drinkAvailabilitySchema>;
