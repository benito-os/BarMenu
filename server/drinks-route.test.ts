// Drink create / update over a real socket, with storage mocked (no
// database). The signed-in owner is a stand-in that sets
// req.session.isAuthenticated, which is all the auth gate reads.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { StorageError } from "./errors";

const storage = vi.hoisted(() => ({
  saveDrinkWithIngredients: vi.fn(),
  updateDrinkWithIngredients: vi.fn(),
  // The old two-step calls. Present so a regression that goes back to them
  // is caught by the "never called" assertions below.
  createDrink: vi.fn(),
  updateDrink: vi.fn(),
  setDrinkIngredients: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_OWNER = { "x-test-owner": "1" };
const send = (method: string, path: string, body: unknown, headers: Record<string, string> = AS_OWNER) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const ingredientGone = () =>
  new StorageError("One of the selected ingredients no longer exists. Reload the page and pick the ingredients again.", {
    status: 400,
    code: "INGREDIENT_NOT_FOUND",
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
  storage.saveDrinkWithIngredients.mockImplementation(async (drink) => ({ id: "d-new", ...drink }));
  storage.updateDrinkWithIngredients.mockImplementation(async (id, data) => ({ id, ...data }));
});

const noTwoStepWrites = () => {
  expect(storage.createDrink).not.toHaveBeenCalled();
  expect(storage.updateDrink).not.toHaveBeenCalled();
  expect(storage.setDrinkIngredients).not.toHaveBeenCalled();
};

describe("POST /api/drinks", () => {
  const body = { menuId: "m1", name: "Martini", section: "Stirred", ingredientIds: ["i1", "i2"] };

  it("saves the drink and its ingredient links in one storage call", async () => {
    const res = await send("POST", "/api/drinks", body);
    expect(res.status).toBe(201);
    expect(storage.saveDrinkWithIngredients).toHaveBeenCalledWith(
      { menuId: "m1", name: "Martini", section: "Stirred" },
      ["i1", "i2"],
    );
    noTwoStepWrites();
  });

  it("links nothing when no ingredients are sent", async () => {
    await send("POST", "/api/drinks", { menuId: "m1", name: "Martini", section: "Stirred" });
    expect(storage.saveDrinkWithIngredients.mock.calls[0][1]).toEqual([]);
  });

  it("answers 400 with a usable message when an ingredient no longer exists", async () => {
    storage.saveDrinkWithIngredients.mockRejectedValue(ingredientGone());
    const res = await send("POST", "/api/drinks", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      code: "INGREDIENT_NOT_FOUND",
      error: expect.stringMatching(/ingredients no longer exists\. Reload/),
    });
  });

  it("answers 400 when the menu no longer exists", async () => {
    storage.saveDrinkWithIngredients.mockRejectedValue(
      new StorageError("That menu no longer exists. Reload the page and choose a menu.", { status: 400, code: "MENU_NOT_FOUND" }),
    );
    const res = await send("POST", "/api/drinks", body);
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("MENU_NOT_FOUND");
  });

  it("still answers 500 for an unexpected failure, and 401 without a session", async () => {
    storage.saveDrinkWithIngredients.mockRejectedValue(new Error("connection reset"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await send("POST", "/api/drinks", body)).status).toBe(500);
    quiet.mockRestore();
    expect((await send("POST", "/api/drinks", body, {})).status).toBe(401);
  });
});

describe("PATCH /api/drinks/:id", () => {
  it("updates fields and links in one storage call", async () => {
    const res = await send("PATCH", "/api/drinks/d1", { name: "Dry Martini", ingredientIds: ["i1"] });
    expect(res.status).toBe(200);
    expect(storage.updateDrinkWithIngredients).toHaveBeenCalledWith("d1", { name: "Dry Martini" }, ["i1"]);
    noTwoStepWrites();
  });

  it("leaves links alone when ingredientIds is not sent, and clears them for an empty list", async () => {
    await send("PATCH", "/api/drinks/d1", { isOutOfStock: true });
    expect(storage.updateDrinkWithIngredients).toHaveBeenLastCalledWith("d1", { isOutOfStock: true }, undefined);
    await send("PATCH", "/api/drinks/d1", { ingredientIds: [] });
    expect(storage.updateDrinkWithIngredients).toHaveBeenLastCalledWith("d1", {}, []);
  });

  it("answers 400 when a link fails, 404 for an unknown drink", async () => {
    storage.updateDrinkWithIngredients.mockRejectedValueOnce(ingredientGone());
    expect((await send("PATCH", "/api/drinks/d1", { name: "X", ingredientIds: ["gone"] })).status).toBe(400);
    storage.updateDrinkWithIngredients.mockResolvedValueOnce(undefined);
    expect((await send("PATCH", "/api/drinks/nope", { name: "X" })).status).toBe(404);
  });
});
