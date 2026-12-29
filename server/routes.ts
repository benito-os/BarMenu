import type { Express, Response } from "express";
import { createServer, type Server } from "http";
import { createOrderLimiter, rateLimitKey } from "./order-rate-limit";
import { timingSafeEqual } from "crypto";
import { neutraliseFormula } from "./csv";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { parseCSV, rowToObject, toCSVRow } from "./csv";
import { rowSaveError } from "./csv-import";
import { restoreDrinkRow, restoreIngredientRow, restoreMenuRow, restoreOrderRow } from "./csv-restore";
import { isStorageError } from "./errors";
import { storage } from "./storage";
import { allowedTransitions, canTransition } from "@shared/orderStatus";
import { registerObjectStorageRoutes } from "./replit_integrations/object_storage";
import {
  analyticsQuerySchema,
  csvImportSchema,
  drinkBulkDeleteSchema,
  drinkBulkUpdateSchema,
  drinkCreateSchema,
  drinkIdParamsSchema,
  drinkReorderSchema,
  drinkUpdateSchema,
  ingredientCreateSchema,
  ingredientUpdateSchema,
  menuCreateSchema,
  menuIdQuerySchema,
  menuSlugSchema,
  menuUpdateSchema,
  idParamsSchema,
  orderBatchUpdateSchema,
  orderCreateSchema,
  orderDetailsUpdateSchema,
  orderIdsQuerySchema,
  orderStatusUpdateSchema,
  settingsUpdateSchema,
} from "@shared/validation";
import { publicDrink, publicSettings } from "./public-view";

const MAX_CSV_ROWS = 5000;

export async function registerRoutes(app: Express): Promise<Server> {
  // `details` (the validator's issue list, ids from storage) is for the
  // signed-in owner. Guests get the sentence in `error`.
  const ownerDetails = (res: Response, details: unknown) =>
    isOwner(res.req) ? { details } : {};

  const respondValidationError = (
    res: Response,
    error: unknown,
    message: string,
  ) => {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ error: message, ...ownerDetails(res, error.issues) });
    }

    return res.status(400).json({ error: message });
  };

  // Generic over the schema itself (not just its output) so that schemas with
  // transforms / pipes — where input and output types differ — still satisfy
  // the constraint. The return type is inferred from the schema's output.
  const validate = <S extends z.ZodTypeAny>(
    schema: S,
    data: unknown,
    res: Response,
    message: string,
  ): z.infer<S> | undefined => {
    const result = schema.safeParse(data);
    if (!result.success) {
      respondValidationError(res, result.error, message);
      return undefined;
    }

    return result.data;
  };

  const mapStorageError = (error: unknown, res: Response) => {
    if (isStorageError(error)) {
      return {
        status: error.options.status,
        body: {
          error: error.message,
          code: error.options.code,
          ...ownerDetails(res, error.options.context),
        },
      } as const;
    }

    return null;
  };

  const requireAuth = (
    req: import("express").Request,
    res: Response,
    next: import("express").NextFunction,
  ) => {
    if (req.session?.isAuthenticated) {
      return next();
    }
    return res.status(401).json({ error: "Authentication required" });
  };

  // For routes that answer both guests and the signed-in owner (server/public-view.ts).
  const isOwner = (req: import("express").Request) => req.session?.isAuthenticated === true;

  // Read dashboard password from env. No source-code fallback — see fail-fast
  // check at boot in server/index.ts for production. In dev, a missing value
  // disables login (returns 401) so credentials are never accidentally hardcoded.
  const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD;

  const passwordMatches = (provided: string, expected: string): boolean => {
    const a = Buffer.from(provided, "utf8");
    const b = Buffer.from(expected, "utf8");
    if (a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  };

  // Rate limit login attempts. With trust proxy = 1 set in index.ts, this keys
  // off X-Forwarded-For (Replit's proxy) so each client IP gets its own bucket.
  // skipSuccessfulRequests so legitimate logins don't burn through the budget.
  const loginRateLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    skipSuccessfulRequests: true,
    message: { error: "Too many login attempts. Please try again in 15 minutes." },
  });

  // POST /api/auth/login - Dashboard login
  app.post("/api/auth/login", loginRateLimit, async (req, res) => {
    try {
      const { username, password } = req.body ?? {};

      // Both must be non-empty strings. A number or an object here used to
      // reach Buffer.from and come back as a 500.
      if (typeof username !== "string" || typeof password !== "string" || !username || !password) {
        return res.status(400).json({ error: "Username and password are required" });
      }

      if (!DASHBOARD_PASSWORD) {
        console.error("DASHBOARD_PASSWORD env var is not set; login disabled");
        return res.status(503).json({ error: "Login is not configured" });
      }

      // Only allow "admin" username
      if (username !== "admin") {
        return res.status(401).json({ error: "Invalid credentials" });
      }

      if (passwordMatches(password, DASHBOARD_PASSWORD)) {
        // Start a new session id at login. Keeping whatever id the browser
        // arrived with would let an id planted before login become a
        // signed-in session.
        req.session.regenerate((regenerateError) => {
          if (regenerateError) {
            console.error("Error starting session:", regenerateError);
            return res.status(500).json({ error: "Session save failed" });
          }
          req.session.isAuthenticated = true;
          // Explicitly save session to ensure it persists
          req.session.save((err) => {
            if (err) {
              console.error("Error saving session:", err);
              return res.status(500).json({ error: "Session save failed" });
            }
            res.json({ success: true });
          });
        });
      } else {
        res.status(401).json({ error: "Invalid credentials" });
      }
    } catch (error) {
      console.error("Error during login:", error);
      res.status(500).json({ error: "Login failed" });
    }
  });

  // GET /api/auth/check - Check if user is authenticated
  app.get("/api/auth/check", async (req, res) => {
    res.json({ isAuthenticated: !!req.session.isAuthenticated });
  });

  // POST /api/auth/logout - Logout
  app.post("/api/auth/logout", async (req, res) => {
    req.session.destroy((err) => {
      if (err) {
        console.error("Error destroying session:", err);
        return res.status(500).json({ error: "Logout failed" });
      }
      // The server-side session is gone; remove the browser's cookie too,
      // so it is not sent (and looked up) on every later request.
      res.clearCookie("connect.sid", { path: "/" });
      res.json({ success: true });
    });
  });

  // A menu marked inactive is the owner's draft or archive. Guests get it as
  // "not found" on every public route; the signed-in owner still sees it.
  const hiddenFromGuest = (menu: { isActive: boolean } | undefined, req: import("express").Request) =>
    !menu || (!menu.isActive && !isOwner(req));

  // GET /api/menus - Every menu for the owner; active menus only for guests.
  app.get("/api/menus", async (req, res) => {
    try {
      const menus = await storage.getAllMenus();
      res.json(isOwner(req) ? menus : menus.filter((menu) => menu.isActive));
    } catch (error) {
      console.error("Error fetching menus:", error);
      res.status(500).json({ error: "Failed to fetch menus" });
    }
  });

  // GET /api/menus/:slug - Get menu by slug
  app.get("/api/menus/:slug", async (req, res) => {
    try {
      const params = validate(menuSlugSchema, req.params, res, "Invalid menu slug");
      if (!params) return;
      const { slug } = params;
      const menu = await storage.getMenuBySlug(slug);

      if (!menu || hiddenFromGuest(menu, req)) {
        return res.status(404).json({ error: "Menu not found" });
      }
      
      res.json(menu);
    } catch (error) {
      console.error("Error fetching menu:", error);
      res.status(500).json({ error: "Failed to fetch menu" });
    }
  });

  // GET /api/menus/:slug/full - A menu and its active drinks in one answer.
  // The guest menu page needs both; fetching them separately cost a second
  // round trip that could not start until the first finished.
  app.get("/api/menus/:slug/full", async (req, res) => {
    try {
      const params = validate(menuSlugSchema, req.params, res, "Invalid menu slug");
      if (!params) return;
      const menu = await storage.getMenuBySlug(params.slug);

      if (!menu || hiddenFromGuest(menu, req)) {
        return res.status(404).json({ error: "Menu not found" });
      }

      const drinks = await storage.getDrinksWithAvailability(menu.id, false);
      res.json({ menu, drinks: isOwner(req) ? drinks : drinks.map(publicDrink) });
    } catch (error) {
      console.error("Error fetching menu with drinks:", error);
      res.status(500).json({ error: "Failed to fetch menu" });
    }
  });

  // POST /api/menus - Create new menu
  app.post("/api/menus", requireAuth, async (req, res) => {
    try {
      const validatedData = validate(menuCreateSchema, req.body, res, "Invalid menu data");
      if (!validatedData) return;
      const menu = await storage.createMenu(validatedData);
      res.status(201).json(menu);
    } catch (error) {
      // A slug another menu already uses is a 409 with a message the owner
      // can act on, not a 500.
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error creating menu:", error);
      res.status(500).json({ error: "Failed to create menu" });
    }
  });

  // PATCH /api/menus/:id - Update menu (any fields including theming)
  app.patch("/api/menus/:id", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Menu id is required");
      if (!params) return;
      const updateData = validate(menuUpdateSchema, req.body, res, "Invalid menu update data");
      if (!updateData) return;

      const menu = await storage.updateMenu(params.id, updateData);
      if (!menu) {
        return res.status(404).json({ error: "Menu not found" });
      }
      res.json(menu);
    } catch (error) {
      // A slug another menu already uses is a 409 with a message the owner
      // can act on, not a 500.
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error updating menu:", error);
      res.status(500).json({ error: "Failed to update menu" });
    }
  });

  // DELETE /api/menus/:id - Delete menu
  app.delete("/api/menus/:id", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Menu id is required");
      if (!params) return;
      await storage.deleteMenu(params.id);
      res.json({ success: true });
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error deleting menu:", error);
      res.status(500).json({ error: "Failed to delete menu" });
    }
  });

  // POST /api/menus/:id/duplicate - Deep-copy a menu + its drinks
  app.post("/api/menus/:id/duplicate", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Menu id is required");
      if (!params) return;
      const copy = await storage.duplicateMenu(params.id);
      res.status(201).json(copy);
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error duplicating menu:", error);
      res.status(500).json({ error: "Failed to duplicate menu" });
    }
  });

  // GET /api/drinks?menuId=xxx - Get drinks by menu ID (active only)
  app.get("/api/drinks", async (req, res) => {
    try {
      const query = validate(menuIdQuerySchema, req.query, res, "menuId query parameter is required");
      if (!query) return;

      // An inactive menu answers a guest like a menu that does not exist: no drinks.
      if (!isOwner(req) && hiddenFromGuest(await storage.getMenuById(query.menuId), req)) {
        return res.json([]);
      }

      const drinks = await storage.getDrinksWithAvailability(query.menuId, false);
      res.json(isOwner(req) ? drinks : drinks.map(publicDrink));
    } catch (error) {
      console.error("Error fetching drinks:", error);
      res.status(500).json({ error: "Failed to fetch drinks" });
    }
  });

  // GET /api/drinks/all?menuId=xxx - Get all drinks by menu ID (including inactive, for admin)
  app.get("/api/drinks/all", requireAuth, async (req, res) => {
    try {
      const query = validate(menuIdQuerySchema, req.query, res, "menuId query parameter is required");
      if (!query) return;

      const drinks = await storage.getDrinksWithAvailability(query.menuId, true);
      res.json(drinks);
    } catch (error) {
      console.error("Error fetching all drinks:", error);
      res.status(500).json({ error: "Failed to fetch all drinks" });
    }
  });

  // GET /api/drinks/:id - Get drink by ID
  app.get("/api/drinks/:id", async (req, res) => {
    try {
      const params = validate(drinkIdParamsSchema, req.params, res, "Invalid drink id");
      if (!params) return;
      const drink = await storage.getDrinkById(params.id);

      // A guest gets a hidden (inactive) drink as "not found", the same as
      // the menu endpoints, which only list active drinks. So is any drink
      // on an inactive menu.
      if (!drink || (!drink.isActive && !isOwner(req))) {
        return res.status(404).json({ error: "Drink not found" });
      }
      if (!isOwner(req) && hiddenFromGuest(await storage.getMenuById(drink.menuId), req)) {
        return res.status(404).json({ error: "Drink not found" });
      }

      res.json(isOwner(req) ? drink : publicDrink(drink));
    } catch (error) {
      console.error("Error fetching drink:", error);
      res.status(500).json({ error: "Failed to fetch drink" });
    }
  });

  // POST /api/drinks - Create new drink
  app.post("/api/drinks", requireAuth, async (req, res) => {
    try {
      const validatedData = validate(drinkCreateSchema, req.body, res, "Invalid drink data");
      if (!validatedData) return;
      const { ingredientIds = [], ...drinkData } = validatedData;
      // One transaction: the drink and its ingredient links are saved
      // together or not at all.
      const drink = await storage.saveDrinkWithIngredients(drinkData, ingredientIds);
      res.status(201).json(drink);
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error creating drink:", error);
      res.status(500).json({ error: "Failed to create drink" });
    }
  });

  // PATCH /api/drinks/reorder - Update drink sort orders
  app.patch("/api/drinks/reorder", requireAuth, async (req, res) => {
    try {
      const payload = validate(drinkReorderSchema, req.body, res, "Invalid reorder payload");
      if (!payload) return;

      await storage.reorderDrinks(payload.drinks);
      res.json({ success: true });
    } catch (error) {
      const mappedError = mapStorageError(error, res);
      if (mappedError) {
        console.warn("Reorder drinks failed", mappedError);
        return res.status(mappedError.status).json(mappedError.body);
      }

      console.error("Error reordering drinks:", error);
      res.status(500).json({ error: "Failed to reorder drinks" });
    }
  });

  // DELETE /api/drinks/bulk - Bulk delete drinks
  app.delete("/api/drinks/bulk", requireAuth, async (req, res) => {
    try {
      const payload = validate(drinkBulkDeleteSchema, req.body, res, "Invalid bulk delete payload");
      if (!payload) return;

      await storage.bulkDeleteDrinks(payload.drinkIds);
      res.json({ success: true, deleted: payload.drinkIds.length });
    } catch (error) {
      const mappedError = mapStorageError(error, res);
      if (mappedError) {
        console.warn("Bulk delete failed", mappedError);
        return res.status(mappedError.status).json(mappedError.body);
      }

      console.error("Error bulk deleting drinks:", error);
      res.status(500).json({ error: "Failed to delete drinks" });
    }
  });

  // PATCH /api/drinks/bulk - Bulk update drinks (activate/deactivate)
  app.patch("/api/drinks/bulk", requireAuth, async (req, res) => {
    try {
      const payload = validate(drinkBulkUpdateSchema, req.body, res, "Invalid bulk update payload");
      if (!payload) return;

      await storage.bulkUpdateDrinks(payload.drinkIds, payload.isActive);
      res.json({ success: true, updated: payload.drinkIds.length });
    } catch (error) {
      const mappedError = mapStorageError(error, res);
      if (mappedError) {
        console.warn("Bulk update failed", mappedError);
        return res.status(mappedError.status).json(mappedError.body);
      }

      console.error("Error bulk updating drinks:", error);
      res.status(500).json({ error: "Failed to update drinks" });
    }
  });

  // POST /api/drinks/:id/duplicate - Copy a drink within its menu
  app.post("/api/drinks/:id/duplicate", requireAuth, async (req, res) => {
    try {
      const params = validate(drinkIdParamsSchema, req.params, res, "Invalid drink id");
      if (!params) return;
      const copy = await storage.duplicateDrink(params.id);
      res.status(201).json(copy);
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error duplicating drink:", error);
      res.status(500).json({ error: "Failed to duplicate drink" });
    }
  });

  // PATCH /api/drinks/:id - Update drink
  app.patch("/api/drinks/:id", requireAuth, async (req, res) => {
    try {
      const params = validate(drinkIdParamsSchema, req.params, res, "Invalid drink id");
      if (!params) return;
      const updateData = validate(drinkUpdateSchema, req.body, res, "Invalid drink update data");
      if (!updateData) return;

      const { ingredientIds, ...drinkUpdates } = updateData;
      const drink = await storage.updateDrinkWithIngredients(params.id, drinkUpdates, ingredientIds);
      if (!drink) {
        return res.status(404).json({ error: "Drink not found" });
      }
      res.json(drink);
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error updating drink:", error);
      res.status(500).json({ error: "Failed to update drink" });
    }
  });

  // GET /api/ingredients - Get all ingredients
  app.get("/api/ingredients", requireAuth, async (_req, res) => {
    try {
      const ingredients = await storage.getIngredients();
      res.json(ingredients);
    } catch (error) {
      console.error("Error fetching ingredients:", error);
      res.status(500).json({ error: "Failed to fetch ingredients" });
    }
  });

  // POST /api/ingredients - Create new ingredient
  app.post("/api/ingredients", requireAuth, async (req, res) => {
    try {
      const validatedData = validate(ingredientCreateSchema, req.body, res, "Invalid ingredient data");
      if (!validatedData) return;
      const ingredient = await storage.createIngredient(validatedData);
      res.status(201).json(ingredient);
    } catch (error) {
      console.error("Error creating ingredient:", error);
      res.status(500).json({ error: "Failed to create ingredient" });
    }
  });

  // PATCH /api/ingredients/:id - Update ingredient
  app.patch("/api/ingredients/:id", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Invalid ingredient id");
      if (!params) return;
      const updateData = validate(ingredientUpdateSchema, req.body, res, "Invalid ingredient update data");
      if (!updateData) return;

      const ingredient = await storage.updateIngredient(params.id, updateData);
      if (!ingredient) {
        return res.status(404).json({ error: "Ingredient not found" });
      }
      res.json(ingredient);
    } catch (error) {
      console.error("Error updating ingredient:", error);
      res.status(500).json({ error: "Failed to update ingredient" });
    }
  });

  // DELETE /api/ingredients/:id - Delete ingredient
  app.delete("/api/ingredients/:id", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Invalid ingredient id");
      if (!params) return;
      await storage.deleteIngredient(params.id);
      res.status(204).send();
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error deleting ingredient:", error);
      res.status(500).json({ error: "Failed to delete ingredient" });
    }
  });

  // GET /api/availability/active-menus - Drinks unavailable due to stock
  app.get("/api/availability/active-menus", requireAuth, async (_req, res) => {
    try {
      const alerts = await storage.getActiveMenuDrinkAlerts();
      res.json(alerts);
    } catch (error) {
      console.error("Error fetching availability alerts:", error);
      res.status(500).json({ error: "Failed to fetch availability alerts" });
    }
  });

  // Order create schema allows menuId to be omitted — handler derives it from
  // the drink record when missing. Built once at registration to avoid
  // rebuilding the schema on every request.
  const publicOrderCreateSchema = orderCreateSchema.extend({
    menuId: orderCreateSchema.shape.menuId.optional(),
  });

  // Guest order rate limit (rules and reasons in server/order-rate-limit.ts).
  // In memory and per instance. The sweep keeps the table small between
  // requests; the interval is unref'd so it doesn't block process exit.
  const orderLimiter = createOrderLimiter();
  setInterval(() => orderLimiter.prune(), 5 * 60 * 1000).unref?.();

  // Tiny TTL cache around storage.getSettings so the rate limit can read
  // its threshold per request without hammering Postgres.
  let cachedSettings: { value: Awaited<ReturnType<typeof storage.getSettings>>; fetchedAt: number } | null = null;
  const SETTINGS_TTL_MS = 30 * 1000;
  const getCachedSettings = async () => {
    if (cachedSettings && Date.now() - cachedSettings.fetchedAt < SETTINGS_TTL_MS) {
      return cachedSettings.value;
    }
    const value = await storage.getSettings();
    cachedSettings = { value, fetchedAt: Date.now() };
    return value;
  };

  // POST /api/orders - Create new order (guest requests drink)
  app.post("/api/orders", async (req, res) => {
    // Set once the limit has been read; a no-op until then.
    let refused = () => {};
    try {
      // Per-network rate limit. orderRateLimitPerHour = 0 disables.
      const currentSettings = await getCachedSettings();
      const limit = currentSettings.orderRateLimitPerHour;
      const limitKey = rateLimitKey(req.ip ?? req.socket.remoteAddress);
      const decision = orderLimiter.check(limitKey, limit);
      if (!decision.allowed) {
        return res.status(429).json({
          error: `Too many orders from this device in the last hour. Try again later.`,
          retryAfterSeconds: decision.retryAfterSeconds,
        });
      }
      // Only a created order counts against the limit. Anything refused
      // below counts against a separate, looser allowance.
      refused = () => {
        if (limit > 0) orderLimiter.recordRefused(limitKey);
      };

      const validatedData = validate(
        publicOrderCreateSchema,
        req.body,
        res,
        "Invalid order data",
      );
      if (!validatedData) return refused();

      // Validate drink and menu relationship before creating the order
      const drink = await storage.getDrinkById(validatedData.drinkId);
      if (!drink) {
        refused();
        return res.status(400).json({ error: "Drink not found" });
      }

      const menuId = validatedData.menuId ?? drink.menuId;

      if (validatedData.menuId && validatedData.menuId !== drink.menuId) {
        refused();
        return res.status(400).json({ error: "Drink does not belong to the specified menu" });
      }

      // An old QR code or an open tab must not order from a menu the owner
      // has since marked inactive. The owner can still order while previewing.
      if (!isOwner(req) && hiddenFromGuest(await storage.getMenuById(drink.menuId), req)) {
        refused();
        return res.status(400).json({ error: "Drink not found" });
      }

      const order = await storage.createOrder({
        ...validatedData,
        menuId,
      });
      if (limit > 0) orderLimiter.recordOrder(limitKey);
      res.status(201).json(order);
    } catch (error) {
      // storage.createOrder re-checks the drink inside the transaction and
      // throws a StorageError (400) when it was 86'd, deactivated, or lost an
      // ingredient between the guest's page load and their tap. Surface that
      // as a 4xx with its message instead of a generic 500 so the guest sees
      // "Drink is out of stock" rather than "try again".
      const mapped = mapStorageError(error, res);
      if (mapped) {
        refused();
        return res.status(mapped.status).json(mapped.body);
      }
      console.error("Error creating order:", error);
      res.status(500).json({ error: "Failed to create order" });
    }
  });

  // A guarded order write changed nothing: between this request's read and
  // its write, the order was served, cancelled or cleared from another tab
  // or device. Say which, so the dashboard can refresh instead of showing
  // an empty success.
  const respondOrderMoved = async (res: Response, id: string, action: "edit" | "update") => {
    const now = await storage.getOrderById(id);
    if (!now) return res.status(404).json({ error: "Order not found" });
    return res.status(409).json({
      error: `This order was just ${now.status === "in_progress" ? "started" : now.status} somewhere else, so it was not ${action === "edit" ? "edited" : "changed"}. Refresh the queue.`,
      status: now.status,
    });
  };

  // GET /api/orders/queue - Get live queue of pending orders
  app.get("/api/orders/queue", requireAuth, async (req, res) => {
    try {
      const queue = await storage.getOrderQueue();
      res.json(queue);
    } catch (error) {
      console.error("Error fetching order queue:", error);
      res.status(500).json({ error: "Failed to fetch order queue" });
    }
  });

  // GET /api/orders/by-ids?ids=a,b,c - Batch lookup for guest order tracking.
  // Public (same as GET /api/orders/:id) so the menu page can poll status
  // without an admin session. Must be registered before /api/orders/:id so the
  // literal "by-ids" path isn't captured as an order id.
  app.get("/api/orders/by-ids", async (req, res) => {
    try {
      const query = validate(
        orderIdsQuerySchema,
        req.query,
        res,
        "Invalid ids query parameter",
      );
      if (!query) return;

      const found = await storage.getOrdersByIds(query.ids);
      res.json(found);
    } catch (error) {
      console.error("Error fetching orders by ids:", error);
      res.status(500).json({ error: "Failed to fetch orders" });
    }
  });

  // GET /api/orders/:id - Get single order by ID
  app.get("/api/orders/:id", async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Order id is required");
      if (!params) return;

      const order = await storage.getOrderById(params.id);
      if (!order) {
        return res.status(404).json({ error: "Order not found" });
      }

      res.json(order);
    } catch (error) {
      console.error("Error fetching order:", error);
      res.status(500).json({ error: "Failed to fetch order" });
    }
  });

  // PATCH /api/orders/:id/details - Edit guest-facing fields (guestName,
  // comments, asMocktail) before the order is served. Separate endpoint from
  // PATCH /api/orders/:id (which is for status transitions) to keep the two
  // workflows clearly distinct. Must be registered before /api/orders/:id so
  // the literal "details" path segment isn't captured as a status update body.
  app.patch("/api/orders/:id/details", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Order id is required");
      if (!params) return;
      const body = validate(
        orderDetailsUpdateSchema,
        req.body,
        res,
        "Invalid order details update payload",
      );
      if (!body) return;

      const current = await storage.getOrderById(params.id);
      if (!current) {
        return res.status(404).json({ error: "Order not found" });
      }
      if (current.status === "served" || current.status === "cancelled") {
        return res.status(400).json({
          error: `Cannot edit details on a ${current.status} order`,
        });
      }

      const updated = await storage.updateOrderDetails(params.id, body);
      if (!updated) return respondOrderMoved(res, params.id, "edit");
      res.json(updated);
    } catch (error) {
      const mapped = mapStorageError(error, res);
      if (mapped) return res.status(mapped.status).json(mapped.body);
      console.error("Error updating order details:", error);
      res.status(500).json({ error: "Failed to update order details" });
    }
  });

  // PATCH /api/orders/:id - Update order status
  app.patch("/api/orders/:id", requireAuth, async (req, res) => {
    try {
      const params = validate(idParamsSchema, req.params, res, "Order id is required");
      if (!params) return;
      const body = validate(orderStatusUpdateSchema, req.body, res, "Invalid order status");
      if (!body) return;

      // Get current order to validate transition
      const currentOrder = await storage.getOrderById(params.id);
      if (!currentOrder) {
        return res.status(404).json({ error: "Order not found" });
      }
      
      // Validate status transitions to enforce workflow (shared/orderStatus.ts)
      if (!canTransition(currentOrder.status, body.status)) {
        return res.status(400).json({
          error: `Invalid status transition from ${currentOrder.status} to ${body.status}`,
          allowedTransitions: allowedTransitions(currentOrder.status),
        });
      }

      const order = await storage.updateOrderStatus(params.id, body.status);
      if (!order) return respondOrderMoved(res, params.id, "update");

      res.json(order);
    } catch (error) {
      console.error("Error updating order:", error);
      res.status(500).json({ error: "Failed to update order" });
    }
  });

  // POST /api/orders/batch - Batch update order statuses
  app.post("/api/orders/batch", requireAuth, async (req, res) => {
    try {
      const payload = validate(
        orderBatchUpdateSchema,
        req.body,
        res,
        "Invalid batch order update payload",
      );
      if (!payload) return;

      // The storage call only moves orders whose current status allows it
      // (same workflow as the single-order route), so an order that was
      // cancelled or served since the bartender's screen last refreshed is
      // left alone and reported as skipped.
      const orderIds = Array.from(new Set(payload.orderIds));
      const updated = await storage.batchUpdateOrderStatus(orderIds, payload.status);
      res.json({ updated, skipped: orderIds.length - updated });
    } catch (error) {
      console.error("Error batch updating orders:", error);
      res.status(500).json({ error: "Failed to batch update orders" });
    }
  });

  // DELETE /api/orders/served - Clear all served orders
  app.delete("/api/orders/served", requireAuth, async (req, res) => {
    try {
      // Hidden, not deleted: the rows stay for analytics and the export.
      // "deleted" is the old name for the same number, kept for open tabs.
      const count = await storage.clearServedOrders();
      res.json({ cleared: count, deleted: count });
    } catch (error) {
      console.error("Error clearing served orders:", error);
      res.status(500).json({ error: "Failed to clear served orders" });
    }
  });

  // GET /api/analytics - Get drink analytics
  app.get("/api/analytics", requireAuth, async (req, res) => {
    try {
      const query = validate(analyticsQuerySchema, req.query, res, "Invalid analytics query");
      if (!query) return;

      const analytics = await storage.getDrinkAnalytics(query.menuId);
      res.json(analytics);
    } catch (error) {
      console.error("Error fetching analytics:", error);
      res.status(500).json({ error: "Failed to fetch analytics" });
    }
  });

  // ============ SETTINGS ENDPOINTS ============

  // GET /api/settings - Get application settings
  app.get("/api/settings", async (req, res) => {
    try {
      const settings = await storage.getSettings();
      // Guests get branding only; the dashboard, signed in, gets all of it.
      res.json(isOwner(req) ? settings : publicSettings(settings));
    } catch (error) {
      console.error("Error fetching settings:", error);
      res.status(500).json({ error: "Failed to fetch settings" });
    }
  });

  // PATCH /api/settings - Update application settings
  app.patch("/api/settings", requireAuth, async (req, res) => {
    try {
      const payload = validate(
        settingsUpdateSchema,
        req.body,
        res,
        "Invalid settings update payload",
      );
      if (!payload) return;

      const settings = await storage.updateSettings(payload);
      // Bust the TTL cache so the new rate limit (and any other tunable)
      // takes effect on the very next request instead of after ~30s.
      cachedSettings = null;
      res.json(settings);
    } catch (error) {
      console.error("Error updating settings:", error);
      res.status(500).json({ error: "Failed to update settings" });
    }
  });

  // ============ EXPORT ENDPOINTS ============

  // Dates go out as ISO 8601: sortable in a spreadsheet, and read back
  // exactly on import.
  const exportDate = (value: Date | string | null | undefined) =>
    value ? new Date(value).toISOString() : "";
  
  // CSV reading and writing live in server/csv.ts.
  // GET /api/export/menus - Export all menus as CSV
  app.get("/api/export/menus", requireAuth, async (req, res) => {
    try {
      const menus = await storage.getAllMenus();
      const headers = ["id", "slug (REQUIRED)", "name (REQUIRED)", "description", "isActive", "heroImageUrl", "backgroundColor", "accentColor", "sectionHeaderColor", "menuTitleColor", "typography", "sections", "createdAt"];
      const rows = menus.map(m => [
        m.id, m.slug, m.name, m.description || "", m.isActive ? "true" : "false",
        m.heroImageUrl || "", m.backgroundColor || "", m.accentColor || "",
        m.sectionHeaderColor || "", m.menuTitleColor || "",
        m.typography || "", (m.sections || []).join("|"), exportDate(m.createdAt)
      ]);
      
      const csv = [toCSVRow(headers), ...rows.map(toCSVRow)].join("\n");
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=menus_export.csv");
      res.send(csv);
    } catch (error) {
      console.error("Error exporting menus:", error);
      res.status(500).json({ error: "Failed to export menus" });
    }
  });

  // GET /api/export/drinks - Export all drinks as CSV
  app.get("/api/export/drinks", requireAuth, async (req, res) => {
    try {
      const menus = await storage.getAllMenus();
      const allDrinks: any[] = [];
      for (const menu of menus) {
        const drinks = await storage.getDrinksWithAvailability(menu.id, true);
        allDrinks.push(...drinks);
      }
      
      const headers = [
        "id", "menuId (REQUIRED)", "name (REQUIRED)", "section (REQUIRED)", "description", "recipe", "style",
        "temperature", "isMocktail", "canBeMocktail", "isStirred", "isShaken",
        "baseSpirit", "isActive", "isOutOfStock", "sortOrder", "ingredientIds"
      ];
      const rows = allDrinks.map(d => [
        d.id, d.menuId, d.name, d.section, d.description || "", d.recipe || "", d.style || "",
        d.temperature || "", d.isMocktail ? "true" : "false", d.canBeMocktail ? "true" : "false",
        d.isStirred ? "true" : "false", d.isShaken ? "true" : "false",
        d.baseSpirit || "", d.isActive ? "true" : "false", d.isOutOfStock ? "true" : "false", d.sortOrder,
        (d.ingredientIds || []).join("|")
      ]);
      
      const csv = [toCSVRow(headers), ...rows.map(toCSVRow)].join("\n");
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=drinks_export.csv");
      res.send(csv);
    } catch (error) {
      console.error("Error exporting drinks:", error);
      res.status(500).json({ error: "Failed to export drinks" });
    }
  });

  // GET /api/export/ingredients - Export all ingredients as CSV
  app.get("/api/export/ingredients", requireAuth, async (req, res) => {
    try {
      const ingredients = await storage.getIngredients();
      const headers = ["id", "name (REQUIRED)", "category", "unit (REQUIRED)", "onHand", "parLevel", "isActive", "createdAt"];
      const rows = ingredients.map(i => [
        i.id, i.name, i.category || "", i.unit, i.onHand, i.parLevel,
        i.isActive ? "true" : "false", exportDate(i.createdAt)
      ]);
      
      const csv = [toCSVRow(headers), ...rows.map(toCSVRow)].join("\n");
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=ingredients_export.csv");
      res.send(csv);
    } catch (error) {
      console.error("Error exporting ingredients:", error);
      res.status(500).json({ error: "Failed to export ingredients" });
    }
  });

  // GET /api/export/orders - Export all orders as CSV
  app.get("/api/export/orders", requireAuth, async (req, res) => {
    try {
      // Every order, not only the open queue: an export that leaves out
      // served and cancelled orders cannot bring history back.
      const orders = await storage.getAllOrdersForExport();
      const headers = [
        "id", "drinkId (REQUIRED)", "menuId (REQUIRED)", "guestName", "comments",
        "asMocktail", "status", "requestedAt", "completedAt", "clearedAt", "drinkName"
      ];
      // guestName and comments are typed by guests, so they are made safe
      // for spreadsheets. Dates go out as ISO 8601, not JavaScript's long
      // "Tue Dec 23 2026 ..." form, which spreadsheets cannot sort.
      const isoDate = exportDate;
      const rows = orders.map(o => [
        o.id, o.drinkId, o.menuId, neutraliseFormula(o.guestName), neutraliseFormula(o.comments),
        o.asMocktail ? "true" : "false", o.status, isoDate(o.requestedAt), isoDate(o.completedAt), isoDate(o.clearedAt), o.drinkName
      ]);
      
      const csv = [toCSVRow(headers), ...rows.map(toCSVRow)].join("\n");
      res.setHeader("Content-Type", "text/csv");
      res.setHeader("Content-Disposition", "attachment; filename=orders_export.csv");
      res.send(csv);
    } catch (error) {
      console.error("Error exporting orders:", error);
      res.status(500).json({ error: "Failed to export orders" });
    }
  });

  // ============ TEMPLATE ENDPOINTS ============
  
  // GET /api/templates/menus - Get empty CSV template for menus
  app.get("/api/templates/menus", requireAuth, async (req, res) => {
    const headers = ["slug (REQUIRED)", "name (REQUIRED)", "description", "isActive", "heroImageUrl", "backgroundColor", "accentColor", "sectionHeaderColor", "menuTitleColor", "typography", "sections"];
    const exampleRow = ["summer-2024", "Summer Menu", "Our summer cocktail selection", "true", "", "#f5f5f5", "#c9a227", "#333333", "#1a1a1a", "Playfair Display", "Classic|Signature|Mocktails"];
    
    const csv = [toCSVRow(headers), toCSVRow(exampleRow)].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=menus_template.csv");
    res.send(csv);
  });

  // GET /api/templates/drinks - Get empty CSV template for drinks
  app.get("/api/templates/drinks", requireAuth, async (req, res) => {
    const headers = [
      "menuId (REQUIRED)", "name (REQUIRED)", "section (REQUIRED)", "description", "recipe", "style",
      "temperature", "isMocktail", "canBeMocktail", "isStirred", "isShaken",
      "baseSpirit", "isActive", "isOutOfStock", "sortOrder"
    ];
    const exampleRow = [
      "menu-uuid-here", "Old Fashioned", "Classic", "A timeless bourbon cocktail", "2oz bourbon, 1/4oz simple, bitters",
      "Strong & Boozy", "cold", "false", "false", "true", "false", "Bourbon", "true", "false", "1"
    ];
    
    const csv = [toCSVRow(headers), toCSVRow(exampleRow)].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=drinks_template.csv");
    res.send(csv);
  });

  // GET /api/templates/ingredients - Get empty CSV template for ingredients
  app.get("/api/templates/ingredients", requireAuth, async (req, res) => {
    const headers = ["name (REQUIRED)", "category", "unit (REQUIRED)", "onHand", "parLevel", "isActive"];
    const exampleRow = ["Buffalo Trace Bourbon", "Spirits", "bottles", "5", "3", "true"];
    
    const csv = [toCSVRow(headers), toCSVRow(exampleRow)].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=ingredients_template.csv");
    res.send(csv);
  });

  // GET /api/templates/orders - Get empty CSV template for orders
  app.get("/api/templates/orders", requireAuth, async (req, res) => {
    const headers = ["drinkId (REQUIRED)", "menuId (REQUIRED)", "guestName", "comments", "asMocktail"];
    const exampleRow = ["drink-uuid-here", "menu-uuid-here", "John", "Extra ice please", "false"];
    
    const csv = [toCSVRow(headers), toCSVRow(exampleRow)].join("\n");
    res.setHeader("Content-Type", "text/csv");
    res.setHeader("Content-Disposition", "attachment; filename=orders_template.csv");
    res.send(csv);
  });

  // ============ IMPORT ENDPOINTS ============
  
  // Validate the import payload (size limit via zod) and parse the CSV.
  // Also enforces a row cap so a multi-million-row CSV can't tie up the loop.
  const parseImportPayload = (
    body: unknown,
    res: Response,
  ): { headers: string[]; rows: string[][] } | undefined => {
    const payload = validate(csvImportSchema, body, res, "Invalid CSV payload");
    if (!payload) return undefined;

    const parsed = parseCSV(payload.csv);
    if (parsed.error) {
      res.status(400).json({ error: parsed.error });
      return undefined;
    }
    if (parsed.rows.length > MAX_CSV_ROWS) {
      res.status(400).json({
        error: `CSV exceeds row limit of ${MAX_CSV_ROWS}`,
        rows: parsed.rows.length,
      });
      return undefined;
    }
    return parsed;
  };

  // Execute an import (or preview of one) for a given entity type. Used by
  // all four /api/import/* endpoints. When ?dryRun=true is passed, validates
  // and returns a sample without touching the DB.
  // A row whose id is already in the database is left alone and counted,
  // so importing the same export twice changes nothing.
  const SKIPPED = Symbol("skipped");
  const createdOrSkipped = (created: boolean) => (created ? undefined : SKIPPED);
  type RowResult<T> = { rowNum: number; data: T } | { rowNum: number; error: string };
  async function executeImport<T>(
    req: import("express").Request,
    res: Response,
    parsed: { headers: string[]; rows: string[][] },
    buildRow: (obj: Record<string, string>) => T | string,
    // Resolves to SKIPPED when the row is already in the database.
    create: (data: T) => Promise<unknown>,
  ): Promise<void> {
    const results: RowResult<T>[] = parsed.rows.map((row, i) => {
      const built = buildRow(rowToObject(parsed.headers, row));
      return typeof built === "string"
        ? { rowNum: i + 2, error: built }
        : { rowNum: i + 2, data: built };
    });

    if (req.query.dryRun === "true") {
      const errors = results
        .filter((r): r is { rowNum: number; error: string } => "error" in r)
        .map((r) => `Row ${r.rowNum}: ${r.error}`);
      const valid = results.filter(
        (r): r is { rowNum: number; data: T } => "data" in r,
      );
      res.json({
        preview: true,
        totalRows: results.length,
        validRows: valid.length,
        errors,
        sample: valid.slice(0, 5).map((r) => r.data),
      });
      return;
    }

    let imported = 0;
    let skipped = 0;
    const errors: string[] = [];
    for (const r of results) {
      if ("error" in r) {
        errors.push(`Row ${r.rowNum}: ${r.error}`);
        continue;
      }
      try {
        if ((await create(r.data)) === SKIPPED) skipped += 1;
        else imported += 1;
      } catch (err) {
        // Not err.message: the query layer's message holds the SQL and the
        // row's values. Log it for the owner's server log, return a sentence.
        console.error(`Import row ${r.rowNum} failed:`, err instanceof Error ? err.message : err);
        errors.push(`Row ${r.rowNum}: ${rowSaveError(err)}`);
      }
    }
    res.json({ imported, skipped, errors });
  }

  // POST /api/import/menus[?dryRun=true] - Import (or preview) menus from CSV
  app.post("/api/import/menus", requireAuth, async (req, res) => {
    try {
      const parsed = parseImportPayload(req.body, res);
      if (!parsed) return;
      await executeImport(
        req,
        res,
        parsed,
        restoreMenuRow,
        async (data) => {
          const { id, ...menu } = data;
          if (!id) return storage.createMenu(menu);
          return createdOrSkipped(await storage.restoreMenu({ ...menu, id }));
        },
      );
    } catch (error) {
      console.error("Error importing menus:", error);
      res.status(500).json({ error: "Failed to import menus" });
    }
  });

  // POST /api/import/drinks[?dryRun=true] - Import (or preview) drinks from CSV
  app.post("/api/import/drinks", requireAuth, async (req, res) => {
    try {
      const parsed = parseImportPayload(req.body, res);
      if (!parsed) return;
      await executeImport(
        req,
        res,
        parsed,
        restoreDrinkRow,
        async (data) => {
          const { id, ingredientIds, ...drink } = data;
          if (id) return createdOrSkipped(await storage.restoreDrink({ ...drink, id }, ingredientIds));
          return ingredientIds.length > 0
            ? storage.saveDrinkWithIngredients(drink, ingredientIds)
            : storage.createDrink(drink);
        },
      );
    } catch (error) {
      console.error("Error importing drinks:", error);
      res.status(500).json({ error: "Failed to import drinks" });
    }
  });

  // POST /api/import/ingredients[?dryRun=true] - Import (or preview) ingredients
  app.post("/api/import/ingredients", requireAuth, async (req, res) => {
    try {
      const parsed = parseImportPayload(req.body, res);
      if (!parsed) return;
      await executeImport(
        req,
        res,
        parsed,
        restoreIngredientRow,
        async (data) => {
          const { id, ...ingredient } = data;
          if (!id) return storage.createIngredient(ingredient);
          return createdOrSkipped(await storage.restoreIngredient({ ...ingredient, id }));
        },
      );
    } catch (error) {
      console.error("Error importing ingredients:", error);
      res.status(500).json({ error: "Failed to import ingredients" });
    }
  });

  // POST /api/import/orders[?dryRun=true] - Import (or preview) orders from CSV
  app.post("/api/import/orders", requireAuth, async (req, res) => {
    try {
      const parsed = parseImportPayload(req.body, res);
      if (!parsed) return;
      await executeImport(
        req,
        res,
        parsed,
        restoreOrderRow,
        async (data) =>
          "id" in data
            ? createdOrSkipped(await storage.restoreOrder(data))
            : storage.createOrder(data),
      );
    } catch (error) {
      console.error("Error importing orders:", error);
      res.status(500).json({ error: "Failed to import orders" });
    }
  });

  // POST /api/barcode/lookup - Look up product info from barcode
  app.post("/api/barcode/lookup", requireAuth, async (req, res) => {
    try {
      const { barcode } = req.body;
      
      if (!barcode || typeof barcode !== "string") {
        return res.status(400).json({ error: "Barcode is required" });
      }

      // Both upstreams are best-effort. A 5s timeout each keeps a slow or
      // unreachable API from holding the bartender's request open; the
      // catch blocks below already fall through to the next source.
      const LOOKUP_TIMEOUT_MS = 5000;

      // Try Open Food Facts API first (free, no API key needed)
      try {
        const response = await fetch(
          `https://world.openfoodfacts.org/api/v0/product/${encodeURIComponent(barcode)}.json`,
          { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) },
        );
        const data = await response.json();
        
        if (data.status === 1 && data.product) {
          const product = data.product;
          return res.json({
            barcode,
            found: true,
            name: product.product_name || product.generic_name || "",
            brand: product.brands || "",
            category: product.categories_tags?.[0]?.replace("en:", "") || "Spirits",
          });
        }
      } catch {
        // Silently fail and try next API
      }

      // Try UPC Database API as fallback (limited free tier)
      try {
        const response = await fetch(
          `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(barcode)}`,
          { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) },
        );
        const data = await response.json();
        
        if (data.items && data.items.length > 0) {
          const item = data.items[0];
          return res.json({
            barcode,
            found: true,
            name: item.title || "",
            brand: item.brand || "",
            category: item.category || "Spirits",
          });
        }
      } catch {
        // Silently fail
      }

      // Product not found
      res.json({
        barcode,
        found: false,
        name: "",
        brand: "",
        category: "",
      });
    } catch (error) {
      console.error("Error looking up barcode:", error);
      res.status(500).json({ error: "Failed to lookup barcode" });
    }
  });

  // Register object storage routes for image uploads
  registerObjectStorageRoutes(app);

  const httpServer = createServer(app);
  return httpServer;
}
