// Menu create / update / duplicate / delete over a real socket, with storage
// mocked (no database). The signed-in owner is a stand-in that sets
// req.session.isAuthenticated, which is all the auth gate reads.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { StorageError } from "./errors";

const storage = vi.hoisted(() => ({
  createMenu: vi.fn(),
  updateMenu: vi.fn(),
  deleteMenu: vi.fn(),
  duplicateMenu: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_OWNER = { "x-test-owner": "1" };

const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = AS_OWNER) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

const slugTaken = (slug: string) =>
  new StorageError(`Another menu already uses the slug "${slug}". Choose a different slug.`, {
    status: 409,
    code: "MENU_SLUG_TAKEN",
    context: { slug },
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
  storage.createMenu.mockImplementation(async (data) => ({ id: "menu-new", ...data }));
  storage.updateMenu.mockImplementation(async (id, data) => ({ id, ...data }));
});

describe("menu routes need the owner", () => {
  it.each([
    ["POST", "/api/menus", { name: "Fall", slug: "fall" }],
    ["PATCH", "/api/menus/m1", { name: "Fall" }],
    ["DELETE", "/api/menus/m1", undefined],
    ["POST", "/api/menus/m1/duplicate", undefined],
  ])("%s %s answers 401 without a session", async (method, path, body) => {
    const res = await send(method, path, body, {});
    expect(res.status).toBe(401);
    for (const fn of Object.values(storage)) expect(fn).not.toHaveBeenCalled();
  });
});

describe("POST /api/menus", () => {
  it("creates a menu, trimming the name and slug", async () => {
    const res = await send("POST", "/api/menus", { name: "  Fall Fireside ", slug: " fall-fireside ", sections: ["Stirred"] });
    expect(res.status).toBe(201);
    expect(storage.createMenu).toHaveBeenCalledWith({ name: "Fall Fireside", slug: "fall-fireside", sections: ["Stirred"] });
  });

  it("answers 409 with a usable message when the slug is taken", async () => {
    storage.createMenu.mockRejectedValue(slugTaken("fall"));
    const res = await send("POST", "/api/menus", { name: "Fall", slug: "fall" });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({
      error: 'Another menu already uses the slug "fall". Choose a different slug.',
      code: "MENU_SLUG_TAKEN",
    });
  });

  it.each([
    ["an empty slug", { name: "Fall", slug: "   " }, /Slug is required/],
    ["a slug with a slash", { name: "Fall", slug: "fall/2026" }, /cannot contain/],
    ["a slug with a question mark", { name: "Fall", slug: "fall?x" }, /cannot contain/],
    ["a slug with a hash", { name: "Fall", slug: "#fall" }, /cannot contain/],
    ["an empty name", { name: " ", slug: "fall" }, /Menu name is required/],
    ["an unknown field", { name: "Fall", slug: "fall", owner: "x" }, /./],
  ])("refuses %s with 400 and the reason", async (_label, body, reason) => {
    const res = await send("POST", "/api/menus", body);
    expect(res.status).toBe(400);
    const json = (await res.json()) as { error: string; details: { message: string }[] };
    expect(json.error).toBe("Invalid menu data");
    expect(json.details[0].message).toMatch(reason);
    expect(storage.createMenu).not.toHaveBeenCalled();
  });

  it("still accepts slugs with capitals or spaces, which existing menus may have", async () => {
    expect((await send("POST", "/api/menus", { name: "Fall", slug: "Fall Fireside" })).status).toBe(201);
  });

  it("answers 500 for an unexpected storage failure", async () => {
    storage.createMenu.mockRejectedValue(new Error("connection reset"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await send("POST", "/api/menus", { name: "Fall", slug: "fall" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Failed to create menu" });
    quiet.mockRestore();
  });
});

describe("PATCH /api/menus/:id", () => {
  it("updates only the fields sent", async () => {
    const res = await send("PATCH", "/api/menus/m1", { isActive: true });
    expect(res.status).toBe(200);
    expect(storage.updateMenu).toHaveBeenCalledWith("m1", { isActive: true });
  });

  it("answers 409 when renaming onto another menu's slug", async () => {
    storage.updateMenu.mockRejectedValue(slugTaken("fall"));
    const res = await send("PATCH", "/api/menus/m1", { slug: "fall" });
    expect(res.status).toBe(409);
    expect((await res.json()).code).toBe("MENU_SLUG_TAKEN");
  });

  it("answers 404 for an unknown menu and 400 for an empty or invalid change", async () => {
    storage.updateMenu.mockResolvedValue(undefined);
    expect((await send("PATCH", "/api/menus/nope", { name: "X" })).status).toBe(404);
    storage.updateMenu.mockClear();
    expect((await send("PATCH", "/api/menus/m1", {})).status).toBe(400);
    expect((await send("PATCH", "/api/menus/m1", { slug: "a/b" })).status).toBe(400);
    expect(storage.updateMenu).not.toHaveBeenCalled();
  });
});

describe("POST /api/menus/:id/duplicate", () => {
  it("returns the copy", async () => {
    storage.duplicateMenu.mockResolvedValue({ id: "m2", slug: "fall-copy", isActive: false });
    const res = await send("POST", "/api/menus/m1/duplicate");
    expect(res.status).toBe(201);
    expect(await res.json()).toMatchObject({ slug: "fall-copy", isActive: false });
  });

  it("answers 404 when the source menu is gone", async () => {
    storage.duplicateMenu.mockRejectedValue(
      new StorageError("Menu not found", { status: 404, code: "DRINK_NOT_FOUND", context: { id: "m1" } }),
    );
    expect((await send("POST", "/api/menus/m1/duplicate")).status).toBe(404);
  });
});
