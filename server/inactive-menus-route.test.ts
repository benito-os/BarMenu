// A menu marked inactive is hidden from guests on every public route and
// still shown to the signed-in owner. Real socket, storage mocked (no
// database); the owner is a stand-in that sets req.session.isAuthenticated.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

const storage = vi.hoisted(() => ({
  getAllMenus: vi.fn(),
  getMenuBySlug: vi.fn(),
  getMenuById: vi.fn(),
  getDrinksWithAvailability: vi.fn(),
  getDrinkById: vi.fn(),
  getSettings: vi.fn(),
  createOrder: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_OWNER = { "x-test-owner": "1" };

const live = { id: "m-live", slug: "tonight", name: "Tonight", isActive: true };
const archived = { id: "m-old", slug: "last-winter", name: "Last Winter", isActive: false };
const menus = [live, archived];
const drink = (id: string, menuId: string) => ({
  id,
  menuId,
  name: id,
  isActive: true,
  isOutOfStock: false,
  isMakeable: true,
  missingIngredients: [],
});
const drinks = [drink("d-live", "m-live"), drink("d-old", "m-old")];

const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers });
const order = (drinkId: string, headers: Record<string, string> = {}) =>
  fetch(`${base}/api/orders`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ drinkId }),
  });

beforeAll(async () => {
  const { registerRoutes } = await import("./routes");
  const app = express();
  app.use(express.json());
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

beforeEach(() => {
  vi.clearAllMocks();
  storage.getAllMenus.mockResolvedValue(menus);
  storage.getMenuBySlug.mockImplementation(async (slug: string) => menus.find((m) => m.slug === slug));
  storage.getMenuById.mockImplementation(async (id: string) => menus.find((m) => m.id === id));
  storage.getDrinkById.mockImplementation(async (id: string) => drinks.find((d) => d.id === id));
  storage.getDrinksWithAvailability.mockImplementation(async (menuId: string) =>
    drinks.filter((d) => d.menuId === menuId),
  );
  storage.getSettings.mockResolvedValue({ orderRateLimitPerHour: 0 });
  storage.createOrder.mockImplementation(async (data) => ({ id: "o1", status: "requested", ...data }));
});

describe("a guest and an inactive menu", () => {
  it("is not in the menu list", async () => {
    const res = await get("/api/menus");
    expect(res.status).toBe(200);
    expect((await res.json()).map((m: { slug: string }) => m.slug)).toEqual(["tonight"]);
  });

  it("is not found by its slug, with or without drinks", async () => {
    for (const path of ["/api/menus/last-winter", "/api/menus/last-winter/full"]) {
      const res = await get(path);
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ error: "Menu not found" });
    }
    expect(storage.getDrinksWithAvailability).not.toHaveBeenCalled();
  });

  it("lists no drinks by menu id, the same as an unknown menu", async () => {
    for (const menuId of ["m-old", "m-unknown"]) {
      const res = await get(`/api/drinks?menuId=${menuId}`);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
    }
    expect(storage.getDrinksWithAvailability).not.toHaveBeenCalled();
  });

  it("does not show one of its drinks by id", async () => {
    const res = await get("/api/drinks/d-old");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Drink not found" });
  });

  it("cannot order from it", async () => {
    const res = await order("d-old");
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Drink not found" });
    expect(storage.createOrder).not.toHaveBeenCalled();
  });
});

describe("a guest and an active menu", () => {
  it("still sees the menu, its drinks, and can order", async () => {
    expect((await get("/api/menus/tonight")).status).toBe(200);
    const full = await (await get("/api/menus/tonight/full")).json();
    expect(full.drinks.map((d: { id: string }) => d.id)).toEqual(["d-live"]);
    expect(await (await get("/api/drinks?menuId=m-live")).json()).toHaveLength(1);
    expect((await get("/api/drinks/d-live")).status).toBe(200);
    expect((await order("d-live")).status).toBe(201);
  });
});

describe("the signed-in owner and an inactive menu", () => {
  it("still sees it everywhere and can order from its preview", async () => {
    const list = await (await get("/api/menus", AS_OWNER)).json();
    expect(list.map((m: { slug: string }) => m.slug)).toEqual(["tonight", "last-winter"]);
    expect((await get("/api/menus/last-winter", AS_OWNER)).status).toBe(200);
    const full = await (await get("/api/menus/last-winter/full", AS_OWNER)).json();
    expect(full.drinks.map((d: { id: string }) => d.id)).toEqual(["d-old"]);
    expect(await (await get("/api/drinks?menuId=m-old", AS_OWNER)).json()).toHaveLength(1);
    expect((await get("/api/drinks/d-old", AS_OWNER)).status).toBe(200);
    expect((await order("d-old", AS_OWNER)).status).toBe(201);
  });
});
