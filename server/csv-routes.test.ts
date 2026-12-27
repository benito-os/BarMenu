// Drinks export -> import over the real routes, with storage mocked (no
// database). The signed-in owner is a stand-in that sets
// req.session.isAuthenticated, which is all the auth gate reads.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

const storage = vi.hoisted(() => ({
  getAllMenus: vi.fn(),
  getDrinksWithAvailability: vi.fn(),
  createDrink: vi.fn(),
  createIngredient: vi.fn(),
  restoreDrink: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_OWNER = { "x-test-owner": "1" };

const importCsv = (entity: string, csv: string, query = "", headers: Record<string, string> = AS_OWNER) =>
  fetch(`${base}/api/import/${entity}${query}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ csv }),
  });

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

const martini = {
  id: "d1",
  menuId: "menu-1",
  name: "Martini",
  section: "Stirred",
  description: 'Cold, clear, "very dry"',
  recipe: "2.5 oz gin\n0.5 oz dry vermouth\nStir, strain",
  style: "Classic",
  temperature: "cold",
  isMocktail: false,
  canBeMocktail: false,
  isStirred: true,
  isShaken: false,
  baseSpirit: "Gin",
  isActive: true,
  isOutOfStock: false,
  sortOrder: 1,
};
const negroni = { ...martini, id: "d2", name: "Negroni", description: null, recipe: "Equal parts", sortOrder: 2 };

beforeEach(() => {
  vi.clearAllMocks();
  storage.getAllMenus.mockResolvedValue([{ id: "menu-1", name: "House" }]);
  storage.getDrinksWithAvailability.mockResolvedValue([martini, negroni]);
  storage.createDrink.mockImplementation(async (data) => ({ id: "new", ...data }));
  storage.createIngredient.mockImplementation(async (data) => ({ id: "new", ...data }));
  storage.restoreDrink.mockResolvedValue(true);
});

describe("drinks export then import", () => {
  it("needs the owner to be signed in", async () => {
    expect((await fetch(`${base}/api/export/drinks`)).status).toBe(401);
    expect((await importCsv("drinks", "name\nx", "", {})).status).toBe(401);
  });

  it("brings a multi-line recipe back as one drink, not several broken rows", async () => {
    const exported = await fetch(`${base}/api/export/drinks`, { headers: AS_OWNER });
    expect(exported.status).toBe(200);
    const csv = await exported.text();

    const res = await importCsv("drinks", csv);

    expect(await res.json()).toEqual({ imported: 2, skipped: 0, errors: [] });
    // Exported rows carry their id, so they are restored under it.
    expect(storage.createDrink).not.toHaveBeenCalled();
    expect(storage.restoreDrink).toHaveBeenCalledTimes(2);
    expect(storage.restoreDrink.mock.calls[0]).toEqual([martini, []]);
    expect(storage.restoreDrink.mock.calls[1][0]).toMatchObject({ id: "d2", name: "Negroni", recipe: "Equal parts", description: null });
  });

  it("with the id column cleared, the same file creates new drinks as before", async () => {
    const csv = await (await fetch(`${base}/api/export/drinks`, { headers: AS_OWNER })).text();
    const res = await importCsv("drinks", csv.replace(/^d[12],/gm, ","));
    expect(await res.json()).toEqual({ imported: 2, skipped: 0, errors: [] });
    expect(storage.restoreDrink).not.toHaveBeenCalled();
    const { id: _id, ...martiniFields } = martini;
    expect(storage.createDrink.mock.calls[0][0]).toEqual(martiniFields);
  });

  it("previews the same file without writing anything", async () => {
    const csv = await (await fetch(`${base}/api/export/drinks`, { headers: AS_OWNER })).text();
    const res = await importCsv("drinks", csv, "?dryRun=true");
    expect(await res.json()).toMatchObject({ preview: true, totalRows: 2, validRows: 2, errors: [] });
    expect(storage.createDrink).not.toHaveBeenCalled();
    expect(storage.restoreDrink).not.toHaveBeenCalled();
  });
});

describe("import errors", () => {
  it("refuses a file with an unclosed quote and says where it starts", async () => {
    const res = await importCsv("drinks", 'menuId,name,section,recipe\nmenu-1,Martini,Stirred,"gin\nvermouth');
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/quote opened on line 2 is never closed/);
    expect(storage.createDrink).not.toHaveBeenCalled();
  });

  it("reports a row with missing required cells by row number and imports the rest", async () => {
    const res = await importCsv("drinks", "menuId (REQUIRED),name (REQUIRED),section (REQUIRED)\nmenu-1,Martini,Stirred\nmenu-1,,Stirred");
    expect(await res.json()).toEqual({ imported: 1, skipped: 0, errors: ["Row 3: menuId, name, and section are required"] });
  });

  it("reads TRUE/FALSE as a spreadsheet writes them", async () => {
    const res = await importCsv("drinks", "menuId,name,section,isActive,isShaken\nmenu-1,Hidden One,Stirred,FALSE,TRUE");
    expect(await res.json()).toEqual({ imported: 1, skipped: 0, errors: [] });
    expect(storage.createDrink.mock.calls[0][0]).toMatchObject({ name: "Hidden One", isActive: false, isShaken: true });
  });

  it("reports a bad value by row and column and does not save that row", async () => {
    const res = await importCsv("ingredients", "name,unit,onHand\nCampari,bottles,2\nRye,bottles,two");
    expect(await res.json()).toEqual({ imported: 1, skipped: 0, errors: ['Row 3: onHand must be a whole number, not "two"'] });
    expect(storage.createIngredient).toHaveBeenCalledTimes(1);
  });

  it("does not send the database's query text back when a row cannot be saved", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    storage.createDrink.mockRejectedValue(
      Object.assign(new Error('Failed query: insert into "drinks" ... params: old-menu-id,Martini'), {
        cause: Object.assign(new Error("fk"), { code: "23503" }),
      }),
    );
    const res = await importCsv("drinks", "menuId,name,section\nold-menu-id,Martini,Stirred");
    const body = (await res.json()) as { imported: number; errors: string[] };
    expect(body.imported).toBe(0);
    expect(body.errors[0]).toMatch(/^Row 2: refers to a menu, drink or ingredient that does not exist/);
    expect(body.errors[0]).not.toMatch(/insert into|params/);
    quiet.mockRestore();
  });

  it("reads a file saved by Excel with a byte-order mark", async () => {
    const res = await importCsv("ingredients", "\ufeffname (REQUIRED),category,unit,onHand,parLevel\r\nCampari,Liqueurs,bottles,2,1\r\n");
    const body = await res.json();
    expect(body).toMatchObject({ imported: 1, errors: [] });
    expect(storage.createIngredient.mock.calls[0][0]).toMatchObject({ name: "Campari", category: "Liqueurs" });
  });
});
