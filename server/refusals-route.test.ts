// What refused requests send back, to guests and to the owner, and deletes of
// rows that are not there. Real socket, storage mocked (no database).
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { StorageError } from "./errors";
import { mocktailProblem, mocktailRefusal } from "./order-rules";

const storage = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getDrinkById: vi.fn(),
  getMenuById: vi.fn(),
  createOrder: vi.fn(),
  deleteMenu: vi.fn(),
  deleteIngredient: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_OWNER = { "x-test-owner": "1" };

const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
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
  storage.getSettings.mockResolvedValue({ orderRateLimitPerHour: 0 });
  storage.getDrinkById.mockResolvedValue({ id: "d1", menuId: "m1" });
  storage.getMenuById.mockResolvedValue({ id: "m1", isActive: true });
});

describe("details in a refused request", () => {
  const badOrder = { drinkId: "d1", menuId: "m1", nope: true };

  it("keeps validation details from a guest", async () => {
    const res = await send("POST", "/api/orders", badOrder);
    expect(res.status).toBe(400);
    expect(await res.json()).toStrictEqual({ error: "Invalid order data" });
  });

  it("gives the owner the validation details", async () => {
    const res = await send("POST", "/api/orders", badOrder, AS_OWNER);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string; details: unknown[] };
    expect(json.details.length).toBeGreaterThan(0);
  });

  const outOfStock = () =>
    new StorageError("Drink is out of stock", {
      status: 400,
      code: "DRINK_OUT_OF_STOCK",
      context: { drinkId: "d1" },
    });

  it("keeps a storage refusal's ids from a guest", async () => {
    storage.createOrder.mockRejectedValue(outOfStock());
    const res = await send("POST", "/api/orders", { drinkId: "d1", menuId: "m1" });
    expect(await res.json()).toStrictEqual({ error: "Drink is out of stock", code: "DRINK_OUT_OF_STOCK" });
  });

  it("tells a guest why a mocktail order was refused, without ids", async () => {
    const problem = mocktailProblem({ isMocktail: false, canBeMocktail: false }, true)!;
    storage.createOrder.mockRejectedValue(mocktailRefusal(problem, { drinkId: "d1" }));
    const res = await send("POST", "/api/orders", { drinkId: "d1", menuId: "m1", asMocktail: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toStrictEqual({
      error: "This drink has no mocktail version. Untick the mocktail option and try again.",
      code: "MOCKTAIL_NOT_OFFERED",
    });
  });

  it("gives the owner a storage refusal's ids", async () => {
    storage.createOrder.mockRejectedValue(outOfStock());
    const res = await send("POST", "/api/orders", { drinkId: "d1", menuId: "m1" }, AS_OWNER);
    expect(await res.json()).toMatchObject({ details: { drinkId: "d1" } });
  });
});

describe.each([
  ["menus", "deleteMenu", 200, "MENU_NOT_FOUND", "Menu not found. It may already have been deleted. Reload the page."],
  [
    "ingredients",
    "deleteIngredient",
    204,
    "INGREDIENT_NOT_FOUND",
    "Ingredient not found. It may already have been deleted. Reload the page.",
  ],
] as const)("DELETE /api/%s/:id", (resource, method, okStatus, code, message) => {
  it("reports success when a row was deleted", async () => {
    storage[method].mockResolvedValue(undefined);
    expect((await send("DELETE", `/api/${resource}/x1`, undefined, AS_OWNER)).status).toBe(okStatus);
  });

  it("answers 404 when there was nothing to delete", async () => {
    storage[method].mockRejectedValue(new StorageError(message, { status: 404, code }));
    const res = await send("DELETE", `/api/${resource}/gone`, undefined, AS_OWNER);
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ error: message, code });
  });
});
