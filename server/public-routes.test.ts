// The same endpoints asked as a guest and as the signed-in owner, over a real
// socket with storage mocked. The owner is a stand-in that sets
// req.session.isAuthenticated, which is all the routes read.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

const martini = {
  id: "d1",
  menuId: "m1",
  name: "Martini",
  recipe: "2.5 oz gin",
  isActive: true,
  ingredientIds: ["i1"],
  missingIngredients: [],
  isMakeable: true,
};
const draft = { id: "d2", menuId: "m1", name: "Draft Idea", recipe: "secret", isActive: false };
const settings = {
  id: "default",
  waitingWarningMinutes: 3,
  waitingUrgentMinutes: 5,
  brandingLogoUrl: null,
  welcomeMessage: "Hello",
  headlineFont: "playfair",
  bodyFont: "inter",
  qrDotStyle: "dots",
  qrEyeStyle: "rounded",
  orderRateLimitPerHour: 10,
};

const storage = vi.hoisted(() => ({
  getMenuBySlug: vi.fn(),
  getDrinksWithAvailability: vi.fn(),
  getDrinkById: vi.fn(),
  getMenuById: vi.fn(),
  getSettings: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const get = async (path: string, owner = false) => {
  const res = await fetch(base + path, { headers: owner ? { "x-test-owner": "1" } : {} });
  return { status: res.status, body: (await res.json()) as any };
};

beforeAll(async () => {
  storage.getMenuBySlug.mockResolvedValue({ id: "m1", slug: "house", name: "House", isActive: true });
  storage.getDrinksWithAvailability.mockResolvedValue([martini]);
  storage.getDrinkById.mockImplementation(async (id: string) => [martini, draft].find((d) => d.id === id));
  storage.getMenuById.mockResolvedValue({ id: "m1", isActive: true });
  storage.getSettings.mockResolvedValue(settings);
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

describe("what a guest receives", () => {
  it.each(["/api/menus/house/full", "/api/drinks?menuId=m1"])("%s has no recipe or ingredient ids", async (path) => {
    const { status, body } = await get(path);
    expect(status).toBe(200);
    const drinks = Array.isArray(body) ? body : body.drinks;
    expect(drinks).toHaveLength(1);
    expect(drinks[0]).not.toHaveProperty("recipe");
    expect(drinks[0]).not.toHaveProperty("ingredientIds");
    // What the guest menu renders is still there.
    expect(drinks[0]).toMatchObject({ name: "Martini", isMakeable: true, missingIngredients: [] });
  });

  it("a single drink has no recipe, and a hidden drink is not found", async () => {
    const visible = await get("/api/drinks/d1");
    expect(visible.status).toBe(200);
    expect(visible.body).not.toHaveProperty("recipe");
    expect((await get("/api/drinks/d2")).status).toBe(404);
    expect((await get("/api/drinks/nope")).status).toBe(404);
  });

  it("settings are branding only", async () => {
    const { body } = await get("/api/settings");
    expect(body).toEqual({
      id: "default",
      brandingLogoUrl: null,
      welcomeMessage: "Hello",
      headlineFont: "playfair",
      bodyFont: "inter",
      qrDotStyle: "dots",
      qrEyeStyle: "rounded",
    });
  });
});

describe("what the signed-in owner receives", () => {
  it("drinks with recipes and ingredient ids, on every endpoint", async () => {
    expect((await get("/api/menus/house/full", true)).body.drinks[0]).toEqual(martini);
    expect((await get("/api/drinks?menuId=m1", true)).body[0]).toEqual(martini);
    expect((await get("/api/drinks/d1", true)).body).toEqual(martini);
    expect((await get("/api/drinks/d2", true)).body).toEqual(draft);
  });

  it("the full settings", async () => {
    expect((await get("/api/settings", true)).body).toEqual(settings);
  });
});
