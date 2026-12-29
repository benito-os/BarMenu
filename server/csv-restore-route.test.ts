// Export a bar, wipe it, import the four files, export again: the files
// must match. Runs over the real routes with an in-memory stand-in for
// storage (no database). The signed-in owner is a stand-in that sets
// req.session.isAuthenticated, which is all the auth gate reads.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

type Rec = Record<string, any>;
const bar = vi.hoisted(() => ({
  menus: [] as Record<string, any>[],
  ingredients: [] as Record<string, any>[],
  drinks: [] as Record<string, any>[],
  links: [] as { drinkId: string; ingredientId: string }[],
  orders: [] as Record<string, any>[],
}));

const storage = vi.hoisted(() => {
  const missing = (code: string) => Object.assign(new Error("Failed query: insert ..."), { cause: { code } });
  return {
    getAllMenus: vi.fn(async () => bar.menus),
    getIngredients: vi.fn(async () => bar.ingredients),
    getDrinksWithAvailability: vi.fn(async (menuId: string) =>
      bar.drinks
        .filter((d) => d.menuId === menuId)
        .map((d) => ({
          ...d,
          ingredientIds: bar.links.filter((l) => l.drinkId === d.id).map((l) => l.ingredientId),
        })),
    ),
    getAllOrdersForExport: vi.fn(async () =>
      bar.orders.map((o) => ({ ...o, drinkName: bar.drinks.find((d) => d.id === o.drinkId)?.name })),
    ),
    restoreMenu: vi.fn(async (menu: Record<string, any>) => {
      if (bar.menus.some((m) => m.id === menu.id)) return false;
      bar.menus.push(menu);
      return true;
    }),
    restoreIngredient: vi.fn(async (ingredient: Record<string, any>) => {
      if (bar.ingredients.some((i) => i.id === ingredient.id)) return false;
      bar.ingredients.push(ingredient);
      return true;
    }),
    restoreDrink: vi.fn(async (drink: Record<string, any>, ingredientIds: string[]) => {
      if (bar.drinks.some((d) => d.id === drink.id)) return false;
      if (!bar.menus.some((m) => m.id === drink.menuId)) throw missing("23503");
      if (ingredientIds.some((id) => !bar.ingredients.some((i) => i.id === id))) throw missing("23503");
      bar.drinks.push(drink);
      for (const ingredientId of ingredientIds) bar.links.push({ drinkId: drink.id, ingredientId });
      return true;
    }),
    restoreOrder: vi.fn(async (order: Record<string, any>) => {
      if (bar.orders.some((o) => o.id === order.id)) return false;
      if (!bar.drinks.some((d) => d.id === order.drinkId)) throw missing("23503");
      bar.orders.push(order);
      return true;
    }),
    createMenu: vi.fn(),
    createIngredient: vi.fn(),
    createDrink: vi.fn(),
    saveDrinkWithIngredients: vi.fn(),
    createOrder: vi.fn(),
  };
});

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_OWNER = { "x-test-owner": "1" };
const ENTITIES = ["menus", "ingredients", "drinks", "orders"] as const;

const exportCsv = async (entity: string) => (await fetch(`${base}/api/export/${entity}`, { headers: AS_OWNER })).text();
const importCsv = async (entity: string, csv: string) =>
  (
    await fetch(`${base}/api/import/${entity}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...AS_OWNER },
      body: JSON.stringify({ csv }),
    })
  ).json() as Promise<{ imported: number; skipped: number; errors: string[] }>;
const exportAll = async () => {
  const files: Record<string, string> = {};
  for (const entity of ENTITIES) files[entity] = await exportCsv(entity);
  return files;
};
const wipe = () => {
  for (const list of Object.values(bar)) list.length = 0;
};

beforeAll(async () => {
  const { registerRoutes } = await import("./routes");
  const app = express();
  app.use(express.json({ limit: "2mb" }));
  app.use((req, _res, next) => {
    (req as any).session = { isAuthenticated: req.headers["x-test-owner"] === "1" };
    next();
  });
  server = await registerRoutes(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const drink = (over: Rec): Rec => ({
  description: null,
  recipe: null,
  style: null,
  temperature: null,
  isMocktail: false,
  canBeMocktail: false,
  isStirred: false,
  isShaken: false,
  baseSpirit: null,
  isActive: true,
  isOutOfStock: false,
  sortOrder: 0,
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  wipe();
  bar.menus.push(
    { id: "m-house", slug: "house", name: "House", description: "The usual", isActive: true, heroImageUrl: null, backgroundColor: "#fff8e7", accentColor: null, sectionHeaderColor: null, menuTitleColor: null, typography: null, sections: ["Stirred", "Shaken"], createdAt: new Date("2026-01-02T03:04:05.000Z") },
    { id: "m-old", slug: "winter-2025", name: "Winter, 2025", description: null, isActive: false, heroImageUrl: null, backgroundColor: null, accentColor: null, sectionHeaderColor: null, menuTitleColor: null, typography: null, sections: [], createdAt: new Date("2025-11-01T00:00:00.000Z") },
  );
  bar.ingredients.push(
    { id: "i-gin", name: "Gin", category: "Spirits", unit: "bottle", onHand: 2, parLevel: 1, isActive: true, createdAt: new Date("2026-01-03T00:00:00.000Z") },
    { id: "i-vermouth", name: "Dry vermouth", category: null, unit: "bottle", onHand: 0, parLevel: 1, isActive: true, createdAt: new Date("2026-01-03T00:00:01.000Z") },
  );
  bar.drinks.push(
    drink({ id: "d-martini", menuId: "m-house", name: "Martini", section: "Stirred", recipe: "2.5 oz gin\n0.5 oz dry vermouth", isStirred: true, isOutOfStock: true, sortOrder: 1 }),
    drink({ id: "d-toddy", menuId: "m-old", name: 'Hot "Toddy"', section: "Warm", isActive: false }),
  );
  bar.links.push({ drinkId: "d-martini", ingredientId: "i-gin" }, { drinkId: "d-martini", ingredientId: "i-vermouth" });
  bar.orders.push(
    { id: "o-1", drinkId: "d-martini", menuId: "m-house", guestName: "=Alex", comments: "no olive,\nplease", asMocktail: false, status: "served", requestedAt: new Date("2026-12-20T20:00:00.000Z"), completedAt: new Date("2026-12-20T20:05:00.000Z"), clearedAt: new Date("2026-12-20T23:30:00.000Z") },
    { id: "o-2", drinkId: "d-martini", menuId: "m-house", guestName: null, comments: null, asMocktail: true, status: "cancelled", requestedAt: new Date("2026-12-20T21:00:00.000Z"), completedAt: new Date("2026-12-20T21:01:00.000Z"), clearedAt: null },
    { id: "o-3", drinkId: "d-martini", menuId: "m-house", guestName: "Sam", comments: null, asMocktail: false, status: "requested", requestedAt: new Date("2026-12-21T19:00:00.000Z"), completedAt: null, clearedAt: null },
  );
});

describe("export, wipe, import", () => {
  it("restores the bar: the second export equals the first", async () => {
    const before = await exportAll();
    const snapshot = JSON.parse(JSON.stringify(bar));
    wipe();

    for (const entity of ENTITIES) {
      const result = await importCsv(entity, before[entity]);
      expect(result.errors, entity).toEqual([]);
      expect(result.skipped, entity).toBe(0);
    }

    expect(await exportAll()).toEqual(before);
    expect(JSON.parse(JSON.stringify(bar))).toEqual(snapshot);
    // Restoring never goes through the "new row" paths: a served order is
    // not re-placed, and an 86'd drink does not block its own history.
    expect(storage.createOrder).not.toHaveBeenCalled();
    expect(storage.createDrink).not.toHaveBeenCalled();
  });

  it("exports finished orders too, with their completion time", async () => {
    const csv = await exportCsv("orders");
    expect(csv).toContain("served");
    expect(csv).toContain("cancelled");
    expect(csv).toContain("2026-12-20T20:05:00.000Z");
  });

  it("importing the same files again adds nothing and says how many rows were skipped", async () => {
    const files = await exportAll();
    const counts = { menus: 2, ingredients: 2, drinks: 2, orders: 3 };
    for (const entity of ENTITIES) {
      expect(await importCsv(entity, files[entity]), entity).toEqual({ imported: 0, skipped: counts[entity], errors: [] });
    }
    expect(await exportAll()).toEqual(files);
  });

  it("drinks before menus: each row says what is missing, nothing half-saved", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const files = await exportAll();
    wipe();
    const result = await importCsv("drinks", files.drinks);
    expect(result.imported).toBe(0);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toMatch(/does not exist/);
    expect(bar.drinks).toEqual([]);
    expect(bar.links).toEqual([]);
    quiet.mockRestore();
  });
});
