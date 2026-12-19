// GET /api/menus/:slug/full over a real socket, with storage mocked so no
// database (and no DATABASE_URL) is needed.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

const storage = vi.hoisted(() => ({
  getMenuBySlug: vi.fn(),
  getDrinksWithAvailability: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;

beforeAll(async () => {
  const { registerRoutes } = await import("./routes");
  const app = express();
  app.use(express.json());
  server = await registerRoutes(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  vi.clearAllMocks();
});

const menu = { id: "menu-1", slug: "late-harvest", name: "Late Harvest", isActive: true };
const drinks = [
  { id: "d1", menuId: "menu-1", name: "Orchard Manhattan", isMakeable: true, missingIngredients: [] },
  { id: "d2", menuId: "menu-1", name: "Pear Sour", isMakeable: false, missingIngredients: ["Lemons"] },
];

describe("GET /api/menus/:slug/full", () => {
  it("returns the menu and its active drinks, with availability, in one answer", async () => {
    storage.getMenuBySlug.mockResolvedValue(menu);
    storage.getDrinksWithAvailability.mockResolvedValue(drinks);

    const res = await fetch(`${base}/api/menus/late-harvest/full`);

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ menu, drinks });
    expect(storage.getMenuBySlug).toHaveBeenCalledWith("late-harvest");
    // false = active drinks only; guests must not see drafts.
    expect(storage.getDrinksWithAvailability).toHaveBeenCalledWith("menu-1", false);
  });

  it("answers 404 for an unknown slug without loading drinks", async () => {
    storage.getMenuBySlug.mockResolvedValue(undefined);

    const res = await fetch(`${base}/api/menus/nope/full`);

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Menu not found" });
    expect(storage.getDrinksWithAvailability).not.toHaveBeenCalled();
  });

  it("answers 500, not a half result, when loading drinks fails", async () => {
    storage.getMenuBySlug.mockResolvedValue(menu);
    storage.getDrinksWithAvailability.mockRejectedValue(new Error("db down"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});

    const res = await fetch(`${base}/api/menus/late-harvest/full`);

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to fetch menu" });
    quiet.mockRestore();
  });

  it("leaves the plain menu endpoint working", async () => {
    storage.getMenuBySlug.mockResolvedValue(menu);
    const res = await fetch(`${base}/api/menus/late-harvest`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(menu);
  });
});
