// The rate limit as the public order route applies it. Its own file and app,
// because the limiter and the settings cache live inside registerRoutes().
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { StorageError } from "./errors";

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
  storage.getSettings.mockResolvedValue({ orderRateLimitPerHour: 2 });
  storage.getDrinkById.mockResolvedValue({ id: "drink-1", menuId: "menu-1" });
  storage.getMenuById.mockResolvedValue({ id: "menu-1", isActive: true });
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

describe("POST /api/orders rate limit (2 orders per hour)", () => {
  it("counts created orders, not refused attempts", async () => {
    // A guest taps a drink that was just 86'd, three times. Storage refuses.
    storage.createOrder.mockRejectedValue(
      new StorageError("Drink is out of stock", { status: 400, code: "DRINK_OUT_OF_STOCK" }),
    );
    for (let i = 0; i < 3; i++) expect((await post({ drinkId: "drink-1" })).status).toBe(400);
    // Junk bodies and an unknown drink do not use it up either.
    for (let i = 0; i < 3; i++) expect((await post({})).status).toBe(400);
    storage.getDrinkById.mockResolvedValueOnce(undefined);
    expect((await post({ drinkId: "nope" })).status).toBe(400);

    // The two orders are still available...
    storage.createOrder.mockImplementation(async (order) => ({ id: "o", status: "requested", ...order }));
    expect((await post({ drinkId: "drink-1" })).status).toBe(201);
    expect((await post({ drinkId: "drink-1" })).status).toBe(201);

    // ...and the third is refused with a wait time, without reaching storage.
    storage.createOrder.mockClear();
    const third = await post({ drinkId: "drink-1" });
    expect(third.status).toBe(429);
    expect((await third.json()).retryAfterSeconds).toBeGreaterThan(3500);
    expect(storage.createOrder).not.toHaveBeenCalled();
  });
});
