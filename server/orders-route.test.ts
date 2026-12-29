// POST /api/orders over a real socket, with storage mocked so no database
// (and no DATABASE_URL) is needed.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { GUEST_NAME_MAX, ID_MAX, ORDER_COMMENTS_MAX } from "@shared/validation";

const storage = vi.hoisted(() => ({
  getSettings: vi.fn(),
  getDrinkById: vi.fn(),
  getMenuById: vi.fn(),
  createOrder: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;

const post = (body: unknown) =>
  fetch(`${base}/api/orders`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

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
  // 0 disables the per-IP rate limit so it cannot interfere with these cases.
  storage.getSettings.mockResolvedValue({ orderRateLimitPerHour: 0 });
  storage.getDrinkById.mockResolvedValue({ id: "drink-1", menuId: "menu-1" });
  storage.getMenuById.mockResolvedValue({ id: "menu-1", isActive: true });
  storage.createOrder.mockImplementation(async (order) => ({ id: "order-1", status: "requested", ...order }));
});

describe("POST /api/orders", () => {
  it("creates an order, trimming the name and deriving menuId from the drink", async () => {
    const res = await post({ drinkId: "drink-1", guestName: "  Alex  ", comments: "extra ice" });
    expect(res.status).toBe(201);
    expect(storage.createOrder).toHaveBeenCalledWith({
      drinkId: "drink-1",
      menuId: "menu-1",
      guestName: "Alex",
      comments: "extra ice",
    });
  });

  it("stores a blank name as no name", async () => {
    const res = await post({ drinkId: "drink-1", menuId: "menu-1", guestName: "   " });
    expect(res.status).toBe(201);
    expect(storage.createOrder.mock.calls[0][0].guestName).toBeUndefined();
  });

  it("accepts name and notes at the limits", async () => {
    const res = await post({
      drinkId: "drink-1",
      guestName: "n".repeat(GUEST_NAME_MAX),
      comments: "c".repeat(ORDER_COMMENTS_MAX),
    });
    expect(res.status).toBe(201);
  });

  it.each([
    ["a name over the limit", { guestName: "n".repeat(GUEST_NAME_MAX + 1) }],
    ["notes over the limit", { comments: "c".repeat(ORDER_COMMENTS_MAX + 1) }],
    ["a drinkId over the limit", { drinkId: "d".repeat(ID_MAX + 1) }],
    ["a menuId over the limit", { menuId: "m".repeat(ID_MAX + 1) }],
    ["an empty drinkId", { drinkId: "" }],
  ])("rejects %s with 400 and never reaches storage", async (_label, override) => {
    const res = await post({ drinkId: "drink-1", ...override });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("Invalid order data");
    expect(storage.getDrinkById).not.toHaveBeenCalled();
    expect(storage.createOrder).not.toHaveBeenCalled();
  });

  it("rejects a menuId that does not match the drink", async () => {
    const res = await post({ drinkId: "drink-1", menuId: "other-menu" });
    expect(res.status).toBe(400);
    expect(storage.createOrder).not.toHaveBeenCalled();
  });
});
