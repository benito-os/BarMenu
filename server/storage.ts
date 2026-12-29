// Reference: blueprint:javascript_database
import {
  type Menu,
  type InsertMenu,
  type Drink,
  type InsertDrink,
  type Order,
  type InsertOrder,
  type DrinkAnalytics,
  type OrderWithDrink,
  type Ingredient,
  type InsertIngredient,
  type Settings,
  type InsertSettings,
  menus,
  drinks,
  drinkIngredients,
  ingredients,
  orders,
  settings
} from "@shared/schema";
import { foreignKeyViolation, isUniqueViolation } from "./errors";
import { db } from "./db";
import { eq, and, sql, inArray, isNull } from "drizzle-orm";
import { withTransaction } from "./transactions";
import { OPEN_ORDER_STATUSES, statusesThatCanBecome } from "@shared/orderStatus";
import { StorageError } from "./errors";
import { copySlugCandidate, retryOnSlugClash } from "./menu-copy";
import { clearedFields, completionFields, mocktailProblem, mocktailRefusal } from "./order-rules";
import type { RestoredOrder } from "./csv-restore";

export interface IStorage {
  // Menu operations
  getAllMenus(): Promise<Menu[]>;
  getMenuBySlug(slug: string): Promise<Menu | undefined>;
  getMenuById(id: string): Promise<Menu | undefined>;
  createMenu(menu: InsertMenu): Promise<Menu>;
  // Restore from an export: insert with the exported id. Each returns
  // false, and changes nothing, when a row with that id already exists.
  restoreMenu(menu: InsertMenu & { id: string; createdAt?: Date }): Promise<boolean>;
  restoreIngredient(ingredient: InsertIngredient & { id: string; createdAt?: Date }): Promise<boolean>;
  restoreDrink(drink: InsertDrink & { id: string }, ingredientIds: string[]): Promise<boolean>;
  restoreOrder(order: RestoredOrder): Promise<boolean>;
  // Every order, open or finished, oldest first, for the export.
  getAllOrdersForExport(): Promise<(Order & { drinkName: string })[]>;
  updateMenu(id: string, data: Partial<Menu>): Promise<Menu | undefined>;
  deleteMenu(id: string): Promise<void>;
  duplicateMenu(id: string): Promise<Menu>;

  // Drink operations
  getDrinksByMenuId(menuId: string): Promise<Drink[]>;
  getAllDrinksByMenuId(menuId: string): Promise<Drink[]>;
  getDrinkById(id: string): Promise<Drink | undefined>;
  createDrink(drink: InsertDrink): Promise<Drink>;
  updateDrink(id: string, data: Partial<Drink>): Promise<Drink | undefined>;
  reorderDrinks(drinks: Array<{ id: string; sortOrder: number }>): Promise<void>;
  bulkDeleteDrinks(drinkIds: string[]): Promise<void>;
  bulkUpdateDrinks(drinkIds: string[], isActive: boolean): Promise<void>;
  setDrinkIngredients(drinkId: string, ingredientIds: string[]): Promise<void>;
  saveDrinkWithIngredients(drink: InsertDrink, ingredientIds: string[]): Promise<Drink>;
  updateDrinkWithIngredients(id: string, data: Partial<Drink>, ingredientIds?: string[]): Promise<Drink | undefined>;
  duplicateDrink(id: string): Promise<Drink>;
  
  // Order operations
  createOrder(order: InsertOrder): Promise<Order>;
  getOrderById(id: string): Promise<Order | undefined>;
  getOrdersByIds(ids: string[]): Promise<Order[]>;
  getOrderQueue(): Promise<OrderWithDrink[]>;
  updateOrderStatus(id: string, status: string): Promise<Order | undefined>;
  updateOrderDetails(id: string, data: { guestName?: string | null; comments?: string | null; asMocktail?: boolean }): Promise<Order | undefined>;
  batchUpdateOrderStatus(orderIds: string[], status: string): Promise<number>;
  // Hides served orders (sets clearedAt) and keeps the rows. Returns how many.
  clearServedOrders(): Promise<number>;
  
  // Analytics operations
  getDrinkAnalytics(menuId?: string): Promise<DrinkAnalytics[]>;

  // Ingredient operations
  getIngredients(): Promise<Ingredient[]>;
  createIngredient(ingredient: InsertIngredient): Promise<Ingredient>;
  updateIngredient(id: string, data: Partial<Ingredient>): Promise<Ingredient | undefined>;
  deleteIngredient(id: string): Promise<void>;

  // Availability operations
  getDrinksWithAvailability(menuId: string, includeInactive?: boolean): Promise<(Drink & {
    ingredientIds: string[];
    missingIngredients: string[];
    isMakeable: boolean;
  })[]>;
  getActiveMenuDrinkAlerts(): Promise<Array<{
    menuId: string;
    menuName: string;
    drinkId: string;
    drinkName: string;
    missingIngredients: string[];
    isOutOfStock: boolean;
  }>>;

  // Settings operations
  getSettings(): Promise<Settings>;
  updateSettings(data: Partial<InsertSettings>): Promise<Settings>;
}

type Tx = Parameters<Parameters<typeof withTransaction>[1]>[0];

async function replaceDrinkIngredients(tx: Tx, drinkId: string, ingredientIds: string[]): Promise<void> {
  await tx.delete(drinkIngredients).where(eq(drinkIngredients.drinkId, drinkId));
  const unique = Array.from(new Set(ingredientIds));
  if (unique.length === 0) return;
  await tx.insert(drinkIngredients).values(unique.map((ingredientId) => ({ drinkId, ingredientId })));
}

// A drink that points at a menu or an ingredient that no longer exists is the
// caller's to fix (reload and pick again), not a server fault: turn the
// database's foreign-key error into a 400 that says which.
function missingReferenceOr(error: unknown): unknown {
  const constraint = foreignKeyViolation(error);
  if (constraint === undefined) return error;
  if (constraint.includes("ingredient")) {
    return new StorageError(
      "One of the selected ingredients no longer exists. Reload the page and pick the ingredients again.",
      { status: 400, code: "INGREDIENT_NOT_FOUND" },
    );
  }
  if (constraint.includes("menu")) {
    return new StorageError("That menu no longer exists. Reload the page and choose a menu.", {
      status: 400,
      code: "MENU_NOT_FOUND",
    });
  }
  return error;
}

// The menus.slug column is unique. Two menus cannot share a URL, so a clash
// is the owner's to fix, not a server fault: turn it into a 409 that says so.
function slugTakenOr(error: unknown, slug: string | undefined): unknown {
  if (!isUniqueViolation(error, "menus_slug_unique")) return error;
  return new StorageError(
    `Another menu already uses the slug "${slug ?? ""}". Choose a different slug.`,
    { status: 409, code: "MENU_SLUG_TAKEN", context: { slug } },
  );
}

export class DatabaseStorage implements IStorage {
  async getAllMenus(): Promise<Menu[]> {
    return await db.select().from(menus).orderBy(sql`${menus.createdAt} DESC`);
  }

  async getMenuBySlug(slug: string): Promise<Menu | undefined> {
    const [menu] = await db.select().from(menus).where(eq(menus.slug, slug));
    return menu || undefined;
  }

  async getMenuById(id: string): Promise<Menu | undefined> {
    const [menu] = await db.select().from(menus).where(eq(menus.id, id));
    return menu || undefined;
  }

  async createMenu(insertMenu: InsertMenu): Promise<Menu> {
    try {
      const [menu] = await db.insert(menus).values(insertMenu).returning();
      return menu;
    } catch (error) {
      throw slugTakenOr(error, insertMenu.slug);
    }
  }

  async restoreMenu(menu: InsertMenu & { id: string; createdAt?: Date }): Promise<boolean> {
    try {
      const inserted = await db
        .insert(menus)
        .values(menu)
        .onConflictDoNothing({ target: menus.id })
        .returning({ id: menus.id });
      return inserted.length > 0;
    } catch (error) {
      throw slugTakenOr(error, menu.slug);
    }
  }

  async restoreIngredient(ingredient: InsertIngredient & { id: string; createdAt?: Date }): Promise<boolean> {
    const inserted = await db
      .insert(ingredients)
      .values(ingredient)
      .onConflictDoNothing({ target: ingredients.id })
      .returning({ id: ingredients.id });
    return inserted.length > 0;
  }

  // The drink and its links are one write, as in saveDrinkWithIngredients.
  // An existing drink is left exactly as it is, links included.
  async restoreDrink(drink: InsertDrink & { id: string }, ingredientIds: string[]): Promise<boolean> {
    try {
      return await withTransaction("restoreDrink", async (tx) => {
        const inserted = await tx
          .insert(drinks)
          .values(drink)
          .onConflictDoNothing({ target: drinks.id })
          .returning({ id: drinks.id });
        if (inserted.length === 0) return false;
        await replaceDrinkIngredients(tx, drink.id, ingredientIds);
        return true;
      });
    } catch (error) {
      throw missingReferenceOr(error);
    }
  }

  async restoreOrder(order: RestoredOrder): Promise<boolean> {
    const inserted = await db
      .insert(orders)
      .values(order)
      .onConflictDoNothing({ target: orders.id })
      .returning({ id: orders.id });
    return inserted.length > 0;
  }

  async getAllOrdersForExport(): Promise<(Order & { drinkName: string })[]> {
    return await db
      .select({
        id: orders.id,
        drinkId: orders.drinkId,
        menuId: orders.menuId,
        guestName: orders.guestName,
        comments: orders.comments,
        asMocktail: orders.asMocktail,
        status: orders.status,
        requestedAt: orders.requestedAt,
        completedAt: orders.completedAt,
        clearedAt: orders.clearedAt,
        drinkName: drinks.name,
      })
      .from(orders)
      .innerJoin(drinks, eq(orders.drinkId, drinks.id))
      .orderBy(orders.requestedAt, orders.id);
  }

  async updateMenu(id: string, data: Partial<Menu>): Promise<Menu | undefined> {
    try {
      const [menu] = await db.update(menus).set(data).where(eq(menus.id, id)).returning();
      return menu || undefined;
    } catch (error) {
      throw slugTakenOr(error, data.slug);
    }
  }

  async deleteMenu(id: string): Promise<void> {
    const deleted = await db.delete(menus).where(eq(menus.id, id)).returning({ id: menus.id });
    if (deleted.length === 0) {
      throw new StorageError("Menu not found. It may already have been deleted. Reload the page.", {
        status: 404,
        code: "MENU_NOT_FOUND",
        context: { id },
      });
    }
  }

  // Deep-copy a menu (including its drinks and the drink-ingredient links)
  // into a new, inactive menu with a unique slug. Used by seasonal rotation
  // workflows where most fields carry over and only a few need editing.
  async duplicateMenu(id: string): Promise<Menu> {
    return await retryOnSlugClash(() => this.duplicateMenuOnce(id));
  }

  private async duplicateMenuOnce(id: string): Promise<Menu> {
    return await withTransaction("duplicateMenu", async (tx) => {
      const [source] = await tx.select().from(menus).where(eq(menus.id, id));
      if (!source) {
        throw new StorageError("Menu not found", {
          status: 404,
          code: "MENU_NOT_FOUND",
          context: { id },
        });
      }

      // Find a free slug. A duplicate running at the same time can still take
      // it first; retryOnSlugClash then runs this transaction again.
      let suffix = 1;
      let candidate = copySlugCandidate(source.slug, suffix);
      while (true) {
        const [taken] = await tx
          .select({ id: menus.id })
          .from(menus)
          .where(eq(menus.slug, candidate));
        if (!taken) break;
        suffix += 1;
        candidate = copySlugCandidate(source.slug, suffix);
      }

      const [copy] = await tx
        .insert(menus)
        .values({
          slug: candidate,
          name: `${source.name} (Copy)`,
          description: source.description,
          isActive: false, // never auto-publish a copy
          heroImageUrl: source.heroImageUrl,
          backgroundColor: source.backgroundColor,
          accentColor: source.accentColor,
          sectionHeaderColor: source.sectionHeaderColor,
          menuTitleColor: source.menuTitleColor,
          typography: source.typography,
          sections: source.sections,
        })
        .returning();

      // Copy every drink on the source menu, preserving section + sort order.
      // Capture an oldId -> newId map so we can carry ingredient associations.
      const sourceDrinks = await tx.select().from(drinks).where(eq(drinks.menuId, id));
      const idMap = new Map<string, string>();
      for (const sd of sourceDrinks) {
        const [newDrink] = await tx
          .insert(drinks)
          .values({
            menuId: copy.id,
            name: sd.name,
            section: sd.section,
            description: sd.description,
            recipe: sd.recipe,
            style: sd.style,
            temperature: sd.temperature,
            isMocktail: sd.isMocktail,
            canBeMocktail: sd.canBeMocktail,
            isStirred: sd.isStirred,
            isShaken: sd.isShaken,
            baseSpirit: sd.baseSpirit,
            isActive: sd.isActive,
            isOutOfStock: false, // fresh menu starts in-stock
            sortOrder: sd.sortOrder,
          })
          .returning();
        idMap.set(sd.id, newDrink.id);
      }

      // Carry ingredient associations across the new drink ids.
      if (idMap.size > 0) {
        const oldDrinkIds = Array.from(idMap.keys());
        const sourceLinks = await tx
          .select()
          .from(drinkIngredients)
          .where(inArray(drinkIngredients.drinkId, oldDrinkIds));

        if (sourceLinks.length > 0) {
          await tx.insert(drinkIngredients).values(
            sourceLinks.map((link) => ({
              drinkId: idMap.get(link.drinkId)!,
              ingredientId: link.ingredientId,
              amount: link.amount,
            })),
          );
        }
      }

      return copy;
    });
  }

  async getDrinksByMenuId(menuId: string): Promise<Drink[]> {
    const results = await this.getDrinksWithAvailability(menuId, false);
    return results.map(({ ingredientIds: _ingredientIds, missingIngredients: _missingIngredients, isMakeable: _isMakeable, ...drink }) => drink);
  }

  async getAllDrinksByMenuId(menuId: string): Promise<Drink[]> {
    const results = await this.getDrinksWithAvailability(menuId, true);
    return results.map(({ ingredientIds: _ingredientIds, missingIngredients: _missingIngredients, isMakeable: _isMakeable, ...drink }) => drink);
  }

  async getDrinkById(id: string): Promise<Drink | undefined> {
    const [drink] = await db.select().from(drinks).where(eq(drinks.id, id));
    return drink || undefined;
  }

  async createDrink(insertDrink: InsertDrink): Promise<Drink> {
    const [drink] = await db.insert(drinks).values(insertDrink).returning();
    return drink;
  }

  async updateDrink(id: string, data: Partial<Drink>): Promise<Drink | undefined> {
    const [drink] = await db.update(drinks).set(data).where(eq(drinks.id, id)).returning();
    return drink || undefined;
  }

  // Create a drink and its ingredient links as one write. Done as two
  // separate writes, a stale ingredient id failed the second one after the
  // drink row was already saved: the owner saw an error, retried, and got
  // duplicate drinks.
  async saveDrinkWithIngredients(insertDrink: InsertDrink, ingredientIds: string[]): Promise<Drink> {
    try {
      return await withTransaction("saveDrinkWithIngredients", async (tx) => {
        const [drink] = await tx.insert(drinks).values(insertDrink).returning();
        await replaceDrinkIngredients(tx, drink.id, ingredientIds);
        return drink;
      });
    } catch (error) {
      throw missingReferenceOr(error);
    }
  }

  // Update a drink and (when given) replace its ingredient links as one
  // write, so a failed link leaves the drink's fields unchanged too.
  async updateDrinkWithIngredients(
    id: string,
    data: Partial<Drink>,
    ingredientIds?: string[],
  ): Promise<Drink | undefined> {
    try {
      return await withTransaction("updateDrinkWithIngredients", async (tx) => {
        const [drink] =
          Object.keys(data).length > 0
            ? await tx.update(drinks).set(data).where(eq(drinks.id, id)).returning()
            : await tx.select().from(drinks).where(eq(drinks.id, id));
        if (!drink) return undefined;
        if (ingredientIds) await replaceDrinkIngredients(tx, id, ingredientIds);
        return drink;
      });
    } catch (error) {
      throw missingReferenceOr(error);
    }
  }

  async reorderDrinks(drinksToUpdate: Array<{ id: string; sortOrder: number }>): Promise<void> {
    await withTransaction("reorderDrinks", async (tx) => {
      const updatedIds: string[] = [];

      for (const { id, sortOrder } of drinksToUpdate) {
        const updated = await tx
          .update(drinks)
          .set({ sortOrder })
          .where(eq(drinks.id, id))
          .returning({ id: drinks.id });

        if (updated.length === 0) {
          throw new StorageError("Drink not found while reordering", {
            status: 404,
            code: "DRINK_NOT_FOUND",
            context: { id },
          });
        }

        updatedIds.push(updated[0].id);
      }

      if (updatedIds.length !== drinksToUpdate.length) {
        throw new StorageError("Mismatch while reordering drinks", {
          status: 409,
          code: "DRINK_UPDATE_MISMATCH",
          context: { expected: drinksToUpdate.length, updated: updatedIds.length },
        });
      }
    });
  }

  async bulkDeleteDrinks(drinkIds: string[]): Promise<void> {
    await withTransaction("bulkDeleteDrinks", async (tx) => {
      const deleted = await tx
        .delete(drinks)
        .where(inArray(drinks.id, drinkIds))
        .returning({ id: drinks.id });

      const deletedIds = new Set(deleted.map((d) => d.id));
      const missing = drinkIds.filter((id) => !deletedIds.has(id));

      if (missing.length > 0) {
        throw new StorageError("Some drinks were not deleted", {
          status: 404,
          code: "DRINK_DELETE_MISMATCH",
          context: { missing },
        });
      }
    });
  }

  async bulkUpdateDrinks(drinkIds: string[], isActive: boolean): Promise<void> {
    await withTransaction("bulkUpdateDrinks", async (tx) => {
      const updated = await tx
        .update(drinks)
        .set({ isActive })
        .where(inArray(drinks.id, drinkIds))
        .returning({ id: drinks.id });

      const updatedIds = new Set(updated.map((d) => d.id));
      const missing = drinkIds.filter((id) => !updatedIds.has(id));

      if (missing.length > 0) {
        throw new StorageError("Some drinks were not updated", {
          status: 404,
          code: "DRINK_UPDATE_MISMATCH",
          context: { missing },
        });
      }
    });
  }

  // Copy a single drink within the same menu. New drink lands at the end of
  // the section (max sortOrder + 1) so it doesn't shuffle other drinks.
  async duplicateDrink(id: string): Promise<Drink> {
    return await withTransaction("duplicateDrink", async (tx) => {
      const [source] = await tx.select().from(drinks).where(eq(drinks.id, id));
      if (!source) {
        throw new StorageError("Drink not found", {
          status: 404,
          code: "DRINK_NOT_FOUND",
          context: { id },
        });
      }

      const [maxRow] = await tx
        .select({ max: sql<number>`COALESCE(MAX(${drinks.sortOrder}), 0)` })
        .from(drinks)
        .where(eq(drinks.menuId, source.menuId));
      const nextSortOrder = (maxRow?.max ?? 0) + 1;

      const [copy] = await tx
        .insert(drinks)
        .values({
          menuId: source.menuId,
          name: `${source.name} (Copy)`,
          section: source.section,
          description: source.description,
          recipe: source.recipe,
          style: source.style,
          temperature: source.temperature,
          isMocktail: source.isMocktail,
          canBeMocktail: source.canBeMocktail,
          isStirred: source.isStirred,
          isShaken: source.isShaken,
          baseSpirit: source.baseSpirit,
          isActive: source.isActive,
          isOutOfStock: false,
          sortOrder: nextSortOrder,
        })
        .returning();

      const sourceLinks = await tx
        .select()
        .from(drinkIngredients)
        .where(eq(drinkIngredients.drinkId, id));

      if (sourceLinks.length > 0) {
        await tx.insert(drinkIngredients).values(
          sourceLinks.map((link) => ({
            drinkId: copy.id,
            ingredientId: link.ingredientId,
            amount: link.amount,
          })),
        );
      }

      return copy;
    });
  }

  async setDrinkIngredients(drinkId: string, ingredientIds: string[]): Promise<void> {
    await withTransaction("setDrinkIngredients", async (tx) => {
      await tx.delete(drinkIngredients).where(eq(drinkIngredients.drinkId, drinkId));

      if (ingredientIds.length === 0) {
        return;
      }

      const uniqueIngredientIds = Array.from(new Set(ingredientIds));
      const values = uniqueIngredientIds.map((ingredientId) => ({
        drinkId,
        ingredientId,
      }));

      await tx.insert(drinkIngredients).values(values);
    });
  }

  async createOrder(insertOrder: InsertOrder): Promise<Order> {
    return await withTransaction("createOrder", async (tx) => {
      const [targetDrink] = await tx
        .select({
          id: drinks.id,
          menuId: drinks.menuId,
          isActive: drinks.isActive,
          isOutOfStock: drinks.isOutOfStock,
          isMocktail: drinks.isMocktail,
          canBeMocktail: drinks.canBeMocktail,
        })
        .from(drinks)
        .where(eq(drinks.id, insertOrder.drinkId));

      if (!targetDrink) {
        throw new StorageError("Drink not found for order", {
          status: 404,
          code: "DRINK_NOT_FOUND",
          context: { drinkId: insertOrder.drinkId },
        });
      }

      if (targetDrink.menuId !== insertOrder.menuId) {
        throw new StorageError("Drink does not belong to menu", {
          status: 400,
          code: "MENU_MISMATCH",
          context: { drinkMenuId: targetDrink.menuId, requestMenuId: insertOrder.menuId },
        });
      }

      if (!targetDrink.isActive) {
        throw new StorageError("Drink is inactive", {
          status: 400,
          code: "DRINK_INACTIVE",
          context: { drinkId: insertOrder.drinkId },
        });
      }

      if (targetDrink.isOutOfStock) {
        throw new StorageError("Drink is out of stock", {
          status: 400,
          code: "DRINK_OUT_OF_STOCK",
          context: { drinkId: insertOrder.drinkId },
        });
      }

      const problem = mocktailProblem(targetDrink, insertOrder.asMocktail);
      if (problem) throw mocktailRefusal(problem, { drinkId: insertOrder.drinkId });

      const [availability] = await tx
        .select({
          missingIngredients: sql<string[]>`
            COALESCE(
              array_agg(DISTINCT ${ingredients.name})
              FILTER (WHERE ${ingredients.id} IS NOT NULL AND (${ingredients.onHand} <= 0 OR ${ingredients.isActive} = false)),
              ARRAY[]::text[]
            )
          `,
        })
        .from(drinks)
        .leftJoin(drinkIngredients, eq(drinks.id, drinkIngredients.drinkId))
        .leftJoin(ingredients, eq(drinkIngredients.ingredientId, ingredients.id))
        .where(eq(drinks.id, insertOrder.drinkId))
        .groupBy(drinks.id);

      if (availability?.missingIngredients && availability.missingIngredients.length > 0) {
        throw new StorageError("Drink ingredients are unavailable", {
          status: 400,
          code: "DRINK_INGREDIENTS_UNAVAILABLE",
          context: {
            drinkId: insertOrder.drinkId,
            missingIngredients: availability.missingIngredients,
          },
        });
      }

      const [order] = await tx.insert(orders).values(insertOrder).returning();

      if (!order) {
        throw new StorageError("Order could not be created", {
          status: 500,
          code: "ORDER_INSERT_FAILED",
        });
      }

      return order;
    });
  }

  async getOrderById(id: string): Promise<Order | undefined> {
    const [order] = await db.select().from(orders).where(eq(orders.id, id));
    return order || undefined;
  }

  async getOrdersByIds(ids: string[]): Promise<Order[]> {
    if (ids.length === 0) return [];
    // A cleared order is gone as far as a guest's status check goes, as it
    // was when clearing deleted the row.
    return await db.select().from(orders).where(and(inArray(orders.id, ids), isNull(orders.clearedAt)));
  }

  async getOrderQueue(): Promise<OrderWithDrink[]> {
    const results = await db
      .select({
        id: orders.id,
        drinkId: orders.drinkId,
        menuId: orders.menuId,
        guestName: orders.guestName,
        comments: orders.comments,
        asMocktail: orders.asMocktail,
        status: orders.status,
        requestedAt: orders.requestedAt,
        completedAt: orders.completedAt,
        clearedAt: orders.clearedAt,
        drinkName: drinks.name,
        drinkSection: drinks.section,
        drinkRecipe: drinks.recipe,
        drinkDescription: drinks.description,
        drinkStyle: drinks.style,
        drinkBaseSpirit: drinks.baseSpirit,
        drinkTemperature: drinks.temperature,
        drinkIsMocktail: drinks.isMocktail,
        drinkCanBeMocktail: drinks.canBeMocktail,
        drinkIsStirred: drinks.isStirred,
        drinkIsShaken: drinks.isShaken,
        drinkIsOutOfStock: drinks.isOutOfStock,
      })
      .from(orders)
      .innerJoin(drinks, eq(orders.drinkId, drinks.id))
      .where(and(inArray(orders.status, ["requested", "in_progress"]), isNull(orders.clearedAt)))
      .orderBy(orders.requestedAt);

    // Map to ensure drinkRecipe is never null (provide fallback)
    return results.map((r): OrderWithDrink => ({
      ...r,
      guestName: r.guestName ?? null,
      drinkRecipe: r.drinkRecipe || "-",
      drinkDescription: r.drinkDescription || "",
      drinkStyle: r.drinkStyle || "",
      drinkBaseSpirit: r.drinkBaseSpirit || "",
      drinkTemperature: r.drinkTemperature || "",
    }));
  }

  // Edit guest-facing fields on a pre-served order. The handler enforces that
  // the order isn't yet in a final state; this storage method is the raw write.
  async updateOrderDetails(
    id: string,
    data: { guestName?: string | null; comments?: string | null; asMocktail?: boolean },
  ): Promise<Order | undefined> {
    const updates: Record<string, unknown> = {};
    if (data.guestName !== undefined) updates.guestName = data.guestName;
    if (data.comments !== undefined) updates.comments = data.comments;
    if (data.asMocktail !== undefined) updates.asMocktail = data.asMocktail;
    if (Object.keys(updates).length === 0) {
      return await this.getOrderById(id);
    }

    // Only an open order can be edited, and that check is part of the UPDATE:
    // an order served or cancelled a moment earlier is left as it is and
    // undefined comes back (the route turns that into a 409).
    const open = and(eq(orders.id, id), inArray(orders.status, [...OPEN_ORDER_STATUSES]));

    if (data.asMocktail !== true) {
      const [order] = await db.update(orders).set(updates).where(open).returning();
      return order || undefined;
    }

    // Asking for a mocktail depends on the drink. The order and drink rows
    // stay locked until the write, so neither can change in between.
    return await withTransaction("updateOrderDetails", async (tx) => {
      const [current] = await tx
        .select({
          asMocktail: orders.asMocktail,
          isMocktail: drinks.isMocktail,
          canBeMocktail: drinks.canBeMocktail,
        })
        .from(orders)
        .innerJoin(drinks, eq(orders.drinkId, drinks.id))
        .where(open)
        .for("update");
      if (!current) return undefined;

      const problem = mocktailProblem(current, data.asMocktail, current.asMocktail);
      if (problem) throw mocktailRefusal(problem, { orderId: id });

      const [order] = await tx.update(orders).set(updates).where(open).returning();
      return order || undefined;
    });
  }

  async updateOrderStatus(id: string, status: string): Promise<Order | undefined> {
    // completedAt and requestedAt (column default) both come from the database clock.
    const updateData: any = { status, ...completionFields(status) };

    // The workflow check is part of the UPDATE, as in batchUpdateOrderStatus.
    // The route also checks before calling, but between its read and this
    // write another tab can serve or cancel the order; without the guard the
    // later write won and a served order could end up cancelled. Returns
    // undefined when the order is missing or no longer in a status that can
    // become `status`.
    const from = statusesThatCanBecome(status);
    if (from.length === 0) return undefined;

    const [order] = await db
      .update(orders)
      .set(updateData)
      .where(and(eq(orders.id, id), inArray(orders.status, from)))
      .returning();

    return order || undefined;
  }

  // Moves only the orders whose current status allows the change (the same
  // workflow the single-order route enforces) and returns how many actually
  // moved. The status check is part of the UPDATE itself, so an order that is
  // cancelled or served a moment before this runs cannot be overwritten.
  async batchUpdateOrderStatus(orderIds: string[], status: string): Promise<number> {
    const from = statusesThatCanBecome(status);
    if (orderIds.length === 0 || from.length === 0) return 0;

    const updateData: any = { status, ...completionFields(status) };

    const updated = await db
      .update(orders)
      .set(updateData)
      .where(and(inArray(orders.id, orderIds), inArray(orders.status, from)))
      .returning({ id: orders.id });

    return updated.length;
  }

  async clearServedOrders(): Promise<number> {
    // One statement, so the number reported is the number hidden. Nothing is
    // deleted: analytics and the export count these rows.
    const cleared = await db
      .update(orders)
      .set(clearedFields())
      .where(and(eq(orders.status, "served"), isNull(orders.clearedAt)))
      .returning({ id: orders.id });
    return cleared.length;
  }

  async getDrinkAnalytics(menuId?: string): Promise<DrinkAnalytics[]> {
    const baseQuery = db
      .select({
        id: drinks.id,
        name: drinks.name,
        section: drinks.section,
        menuId: drinks.menuId,
        orderCount: sql<number>`CAST(COUNT(CASE WHEN ${orders.status} != 'cancelled' THEN ${orders.id} END) AS INTEGER)`,
      })
      .from(drinks)
      .leftJoin(orders, eq(orders.drinkId, drinks.id))
      .groupBy(drinks.id, drinks.name, drinks.section, drinks.menuId);

    const results = menuId
      ? await baseQuery.where(eq(drinks.menuId, menuId))
      : await baseQuery;

    return results.map(result => ({
      ...result,
      isNeverMade: result.orderCount === 0,
    }));
  }

  async getIngredients(): Promise<Ingredient[]> {
    return await db.select().from(ingredients).orderBy(ingredients.name);
  }

  async createIngredient(insertIngredient: InsertIngredient): Promise<Ingredient> {
    const [ingredient] = await db.insert(ingredients).values(insertIngredient).returning();
    return ingredient;
  }

  async updateIngredient(id: string, data: Partial<Ingredient>): Promise<Ingredient | undefined> {
    const [ingredient] = await db.update(ingredients).set(data).where(eq(ingredients.id, id)).returning();
    return ingredient || undefined;
  }

  async deleteIngredient(id: string): Promise<void> {
    // First delete drink-ingredient associations to avoid orphaned references
    await db.delete(drinkIngredients).where(eq(drinkIngredients.ingredientId, id));
    // Then delete the ingredient
    const deleted = await db
      .delete(ingredients)
      .where(eq(ingredients.id, id))
      .returning({ id: ingredients.id });
    if (deleted.length === 0) {
      throw new StorageError("Ingredient not found. It may already have been deleted. Reload the page.", {
        status: 404,
        code: "INGREDIENT_NOT_FOUND",
        context: { id },
      });
    }
  }

  async getDrinksWithAvailability(menuId: string, includeInactive = false): Promise<(Drink & {
    ingredientIds: string[];
    missingIngredients: string[];
    isMakeable: boolean;
  })[]> {
    const results = await db
      .select({
        id: drinks.id,
        menuId: drinks.menuId,
        name: drinks.name,
        section: drinks.section,
        description: drinks.description,
        recipe: drinks.recipe,
        style: drinks.style,
        temperature: drinks.temperature,
        isMocktail: drinks.isMocktail,
        canBeMocktail: drinks.canBeMocktail,
        isStirred: drinks.isStirred,
        isShaken: drinks.isShaken,
        baseSpirit: drinks.baseSpirit,
        isActive: drinks.isActive,
        isOutOfStock: drinks.isOutOfStock,
        sortOrder: drinks.sortOrder,
        ingredientIds: sql<string[]>`
          COALESCE(
            array_agg(DISTINCT ${drinkIngredients.ingredientId})
            FILTER (WHERE ${drinkIngredients.ingredientId} IS NOT NULL),
            ARRAY[]::text[]
          )
        `,
        missingIngredients: sql<string[]>`
          COALESCE(
            array_agg(DISTINCT ${ingredients.name})
            FILTER (WHERE ${ingredients.id} IS NOT NULL AND (${ingredients.onHand} <= 0 OR ${ingredients.isActive} = false)),
            ARRAY[]::text[]
          )
        `,
      })
      .from(drinks)
      .leftJoin(drinkIngredients, eq(drinks.id, drinkIngredients.drinkId))
      .leftJoin(ingredients, eq(drinkIngredients.ingredientId, ingredients.id))
      .where(
        includeInactive
          ? eq(drinks.menuId, menuId)
          : and(eq(drinks.menuId, menuId), eq(drinks.isActive, true)),
      )
      .groupBy(drinks.id)
      // name and id break ties, so drinks that share a position come back in
      // the same order on every request.
      .orderBy(drinks.section, drinks.sortOrder, drinks.name, drinks.id);

    return results.map((drink) => ({
      ...drink,
      ingredientIds: drink.ingredientIds ?? [],
      missingIngredients: drink.missingIngredients ?? [],
      isMakeable: !drink.isOutOfStock && (drink.missingIngredients ?? []).length === 0,
    }));
  }

  async getActiveMenuDrinkAlerts(): Promise<Array<{
    menuId: string;
    menuName: string;
    drinkId: string;
    drinkName: string;
    missingIngredients: string[];
    isOutOfStock: boolean;
  }>> {
    const activeMenus = await db
      .select({ id: menus.id, name: menus.name })
      .from(menus)
      .where(eq(menus.isActive, true));

    if (activeMenus.length === 0) {
      return [];
    }

    const menuIds = activeMenus.map((menu) => menu.id);
    const menuNameLookup = new Map(activeMenus.map((menu) => [menu.id, menu.name]));

    const results = await db
      .select({
        menuId: drinks.menuId,
        drinkId: drinks.id,
        drinkName: drinks.name,
        isOutOfStock: drinks.isOutOfStock,
        missingIngredients: sql<string[]>`
          COALESCE(
            array_agg(DISTINCT ${ingredients.name})
            FILTER (WHERE ${ingredients.id} IS NOT NULL AND (${ingredients.onHand} <= 0 OR ${ingredients.isActive} = false)),
            ARRAY[]::text[]
          )
        `,
      })
      .from(drinks)
      .leftJoin(drinkIngredients, eq(drinks.id, drinkIngredients.drinkId))
      .leftJoin(ingredients, eq(drinkIngredients.ingredientId, ingredients.id))
      .where(and(inArray(drinks.menuId, menuIds), eq(drinks.isActive, true)))
      .groupBy(drinks.id)
      // A fixed order, so the dashboard's list does not reshuffle between polls.
      .orderBy(drinks.name, drinks.id);

    return results
      .filter((drink) => drink.isOutOfStock || (drink.missingIngredients ?? []).length > 0)
      .map((drink) => ({
        menuId: drink.menuId,
        menuName: menuNameLookup.get(drink.menuId) ?? "Active Menu",
        drinkId: drink.drinkId,
        drinkName: drink.drinkName,
        missingIngredients: drink.missingIngredients ?? [],
        isOutOfStock: drink.isOutOfStock,
      }));
  }

  async getSettings(): Promise<Settings> {
    const [existing] = await db.select().from(settings).where(eq(settings.id, "default"));
    if (existing) {
      return existing;
    }
    // First use: create the single settings row. Two requests can get here
    // at once on a fresh database (the guest page and an order both read
    // settings); a plain INSERT made the second one fail on the primary key
    // and answer 500. ON CONFLICT DO NOTHING lets both through, and the
    // follow-up SELECT returns the row whichever request created it.
    await db
      .insert(settings)
      .values({ id: "default", waitingWarningMinutes: 3, waitingUrgentMinutes: 5 })
      .onConflictDoNothing();
    const [row] = await db.select().from(settings).where(eq(settings.id, "default"));
    return row;
  }

  async updateSettings(data: Partial<InsertSettings>): Promise<Settings> {
    // Ensure settings row exists first
    await this.getSettings();
    const [updated] = await db
      .update(settings)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(settings.id, "default"))
      .returning();
    return updated;
  }
}

export const storage = new DatabaseStorage();
