// The path a guest and the bartender walk when a drink is 86'd mid-service,
// across the real routes: guest menu -> bartender 86s the drink -> guest menu
// shows it -> a late order is refused with a reason -> restock -> order goes
// through. Storage is a small in-memory stand-in that mirrors the rules in
// DatabaseStorage (isMakeable, createOrder's refusals), so no database is used.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { StorageError } from "./errors";

type FakeDrink = {
  id: string;
  menuId: string;
  name: string;
  isActive: boolean;
  isOutOfStock: boolean;
  missingIngredients: string[];
};

const state = vi.hoisted(() => ({ drinks: [] as any[], orders: [] as any[] }));

const storage = vi.hoisted(() => ({
  getSettings: async () => ({ orderRateLimitPerHour: 0 }),
  getMenuBySlug: async (slug: string) =>
    slug === "late-harvest" ? { id: "menu-1", slug, name: "Late Harvest", isActive: true } : undefined,
  getDrinksWithAvailability: async (menuId: string, includeInactive = false) =>
    state.drinks
      .filter((d) => d.menuId === menuId && (includeInactive || d.isActive))
      .map((d) => ({ ...d, isMakeable: !d.isOutOfStock && d.missingIngredients.length === 0 })),
  getMenuById: async (id: string) =>
    id === "menu-1" ? { id, slug: "late-harvest", name: "Late Harvest", isActive: true } : undefined,
  getDrinkById: async (id: string) => state.drinks.find((d) => d.id === id),
  updateDrinkWithIngredients: async (id: string, data: Record<string, unknown>) => {
    const drink = state.drinks.find((d) => d.id === id);
    return drink ? Object.assign(drink, data) : undefined;
  },
  createOrder: async (order: { drinkId: string }) => {
    const drink = state.drinks.find((d) => d.id === order.drinkId);
    if (drink.isOutOfStock) {
      throw new StorageError("Drink is out of stock", {
        status: 400,
        code: "DRINK_OUT_OF_STOCK",
        context: { drinkId: order.drinkId },
      });
    }
    const saved = { id: `order-${state.orders.length + 1}`, status: "requested", ...order };
    state.orders.push(saved);
    return saved;
  },
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;

// Stands in for a signed-in bartender. The routes' auth gate only reads
// req.session.isAuthenticated, so the test sets that directly instead of
// running a cookie session (login itself is not what this file tests).
const AS_BARTENDER = { "x-test-bartender": "1" };

const json = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const guestMenu = async () => {
  const res = await fetch(`${base}/api/menus/late-harvest/full`);
  expect(res.status).toBe(200);
  const body = (await res.json()) as { drinks: (FakeDrink & { isMakeable: boolean })[] };
  return Object.fromEntries(body.drinks.map((d) => [d.name, d]));
};

beforeAll(async () => {
  const { registerRoutes } = await import("./routes");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = { isAuthenticated: req.headers["x-test-bartender"] === "1" };
    next();
  });
  server = await registerRoutes(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  state.orders.length = 0;
  state.drinks.length = 0;
  state.drinks.push(
    { id: "d1", menuId: "menu-1", name: "Orchard Manhattan", isActive: true, isOutOfStock: false, missingIngredients: [] },
    { id: "d2", menuId: "menu-1", name: "Pear Sour", isActive: true, isOutOfStock: false, missingIngredients: ["Lemons"] },
    { id: "d3", menuId: "menu-1", name: "Draft Idea", isActive: false, isOutOfStock: false, missingIngredients: [] },
  );
});

describe("guest menu payload", () => {
  it("lists active drinks only and says which can be made", async () => {
    const menu = await guestMenu();
    expect(Object.keys(menu)).toEqual(["Orchard Manhattan", "Pear Sour"]);
    expect(menu["Orchard Manhattan"]).toMatchObject({ isMakeable: true, isOutOfStock: false });
    expect(menu["Pear Sour"]).toMatchObject({ isMakeable: false, missingIngredients: ["Lemons"] });
  });
});

describe("86 a drink while a guest has the menu open", () => {
  it("only a signed-in bartender can 86 a drink", async () => {
    const res = await json("PATCH", "/api/drinks/d1", { isOutOfStock: true });
    expect(res.status).toBe(401);
    expect((await guestMenu())["Orchard Manhattan"].isOutOfStock).toBe(false);
  });

  it("the next guest menu load shows the drink out of stock, and restocking brings it back", async () => {
    expect((await json("PATCH", "/api/drinks/d1", { isOutOfStock: true }, AS_BARTENDER)).status).toBe(200);
    expect((await guestMenu())["Orchard Manhattan"]).toMatchObject({ isOutOfStock: true, isMakeable: false });

    expect((await json("PATCH", "/api/drinks/d1", { isOutOfStock: false }, AS_BARTENDER)).status).toBe(200);
    expect((await guestMenu())["Orchard Manhattan"]).toMatchObject({ isOutOfStock: false, isMakeable: true });
  });

  it("an order placed from a stale menu is refused with a 400 the guest page can act on", async () => {
    await json("PATCH", "/api/drinks/d1", { isOutOfStock: true }, AS_BARTENDER);

    const res = await json("POST", "/api/orders", { drinkId: "d1", menuId: "menu-1", guestName: "Alex" });

    // 400 (not 500) is what makes the guest page show the reason and reload the menu.
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: "Drink is out of stock", code: "DRINK_OUT_OF_STOCK" });
    expect(state.orders).toHaveLength(0);
  });

  it("the same order goes through once the drink is restocked", async () => {
    await json("PATCH", "/api/drinks/d1", { isOutOfStock: true }, AS_BARTENDER);
    await json("PATCH", "/api/drinks/d1", { isOutOfStock: false }, AS_BARTENDER);

    const res = await json("POST", "/api/orders", { drinkId: "d1", menuId: "menu-1", guestName: "Alex" });

    expect(res.status).toBe(201);
    expect(state.orders).toEqual([
      { id: "order-1", status: "requested", drinkId: "d1", menuId: "menu-1", guestName: "Alex" },
    ]);
  });

  it("86ing one drink leaves the others orderable", async () => {
    state.drinks[1].missingIngredients = [];
    await json("PATCH", "/api/drinks/d1", { isOutOfStock: true }, AS_BARTENDER);

    const menu = await guestMenu();
    expect(menu["Pear Sour"].isMakeable).toBe(true);
    expect((await json("POST", "/api/orders", { drinkId: "d2", menuId: "menu-1" })).status).toBe(201);
  });
});
