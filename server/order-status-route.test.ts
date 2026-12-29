// PATCH /api/orders/:id and POST /api/orders/batch over a real socket, with
// storage mocked (no database). The signed-in bartender is a stand-in that
// sets req.session.isAuthenticated, which is all the auth gate reads.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { mocktailRefusal } from "./order-rules";

const storage = vi.hoisted(() => ({
  getOrderById: vi.fn(),
  updateOrderStatus: vi.fn(),
  batchUpdateOrderStatus: vi.fn(),
  updateOrderDetails: vi.fn(),
  clearServedOrders: vi.fn(),
  deleteServedOrders: vi.fn(),
}));

vi.mock("./storage", () => ({ storage }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

let server: Server;
let base: string;
const AS_BARTENDER = { "x-test-bartender": "1" };

const send = (method: string, path: string, body: unknown, headers: Record<string, string> = AS_BARTENDER) =>
  fetch(base + path, {
    method,
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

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
  vi.clearAllMocks();
  storage.updateOrderStatus.mockImplementation(async (id, status) => ({ id, status }));
});

describe("PATCH /api/orders/:id", () => {
  it("needs a signed-in bartender", async () => {
    const res = await send("PATCH", "/api/orders/o1", { status: "in_progress" }, {});
    expect(res.status).toBe(401);
    expect(storage.updateOrderStatus).not.toHaveBeenCalled();
  });

  it.each([
    ["requested", "in_progress"],
    ["requested", "cancelled"],
    ["in_progress", "served"],
    ["in_progress", "cancelled"],
  ])("allows %s -> %s", async (from, to) => {
    storage.getOrderById.mockResolvedValue({ id: "o1", status: from });
    const res = await send("PATCH", "/api/orders/o1", { status: to });
    expect(res.status).toBe(200);
    expect(storage.updateOrderStatus.mock.calls[0].slice(0, 2)).toEqual(["o1", to]);
  });

  // completedAt comes from the database clock (order-rules.ts), so the route
  // must not hand storage a time from the app server's clock.
  it("passes no time of its own to storage", async () => {
    storage.getOrderById.mockResolvedValue({ id: "o1", status: "in_progress" });
    await send("PATCH", "/api/orders/o1", { status: "served" });
    expect(storage.updateOrderStatus).toHaveBeenCalledWith("o1", "served");
  });

  it.each([
    ["requested", "served", ["in_progress", "cancelled"]],
    ["in_progress", "requested", ["served", "cancelled"]],
    ["served", "in_progress", []],
    ["served", "cancelled", []],
    ["cancelled", "served", []],
    ["cancelled", "requested", []],
  ])("refuses %s -> %s and says what is allowed", async (from, to, allowed) => {
    storage.getOrderById.mockResolvedValue({ id: "o1", status: from });
    const res = await send("PATCH", "/api/orders/o1", { status: to });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: `Invalid status transition from ${from} to ${to}`,
      allowedTransitions: allowed,
    });
    expect(storage.updateOrderStatus).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown order and 400 for an unknown status", async () => {
    storage.getOrderById.mockResolvedValue(undefined);
    expect((await send("PATCH", "/api/orders/nope", { status: "served" })).status).toBe(404);
    expect((await send("PATCH", "/api/orders/o1", { status: "done" })).status).toBe(400);
    expect(storage.updateOrderStatus).not.toHaveBeenCalled();
  });
});

describe("two tabs change the same order", () => {
  // The route reads the order, checks the workflow, then writes. Storage's
  // write is guarded by status, so when another tab got in between, it
  // changes nothing and returns undefined.
  it("answers 409 with the order's real status when it was served in between", async () => {
    storage.getOrderById
      .mockResolvedValueOnce({ id: "o1", status: "in_progress" }) // this tab's read
      .mockResolvedValueOnce({ id: "o1", status: "served" }); // re-read after the write changed nothing
    storage.updateOrderStatus.mockResolvedValue(undefined);

    const res = await send("PATCH", "/api/orders/o1", { status: "cancelled" });

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: "This order was just served somewhere else, so it was not changed. Refresh the queue.",
      status: "served",
    });
  });

  it("answers 404, not an empty 200, when the order was cleared in between", async () => {
    storage.getOrderById.mockResolvedValueOnce({ id: "o1", status: "in_progress" }).mockResolvedValueOnce(undefined);
    storage.updateOrderStatus.mockResolvedValue(undefined);

    const res = await send("PATCH", "/api/orders/o1", { status: "served" });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Order not found" });
  });
});

describe("PATCH /api/orders/:id/details", () => {
  it("saves details on an open order", async () => {
    storage.getOrderById.mockResolvedValue({ id: "o1", status: "requested" });
    storage.updateOrderDetails.mockResolvedValue({ id: "o1", status: "requested", guestName: "Sam" });
    const res = await send("PATCH", "/api/orders/o1/details", { guestName: "Sam" });
    expect(res.status).toBe(200);
    expect(storage.updateOrderDetails).toHaveBeenCalledWith("o1", { guestName: "Sam" });
  });

  it("refuses a served or cancelled order", async () => {
    for (const status of ["served", "cancelled"]) {
      storage.getOrderById.mockResolvedValue({ id: "o1", status });
      expect((await send("PATCH", "/api/orders/o1/details", { comments: "x" })).status).toBe(400);
    }
    expect(storage.updateOrderDetails).not.toHaveBeenCalled();
  });

  it("answers 409 when the order was served between the read and the write", async () => {
    storage.getOrderById
      .mockResolvedValueOnce({ id: "o1", status: "in_progress" })
      .mockResolvedValueOnce({ id: "o1", status: "served" });
    storage.updateOrderDetails.mockResolvedValue(undefined);

    const res = await send("PATCH", "/api/orders/o1/details", { comments: "no ice" });

    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ status: "served", error: expect.stringMatching(/was not edited/) });
  });

  it("answers 400 with the sentence when the drink has no mocktail version", async () => {
    storage.getOrderById.mockResolvedValue({ id: "o1", status: "requested" });
    storage.updateOrderDetails.mockRejectedValue(
      mocktailRefusal("This drink has no mocktail version. Untick the mocktail option and try again."),
    );
    const res = await send("PATCH", "/api/orders/o1/details", { asMocktail: true });
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      error: "This drink has no mocktail version. Untick the mocktail option and try again.",
      code: "MOCKTAIL_NOT_OFFERED",
    });
  });

  it("needs a signed-in bartender", async () => {
    expect((await send("PATCH", "/api/orders/o1/details", { comments: "x" }, {})).status).toBe(401);
  });
});

describe("POST /api/orders/batch", () => {
  it("needs a signed-in bartender", async () => {
    const res = await send("POST", "/api/orders/batch", { orderIds: ["o1"], status: "served" }, {});
    expect(res.status).toBe(401);
    expect(storage.batchUpdateOrderStatus).not.toHaveBeenCalled();
  });

  it("reports how many orders moved and how many were skipped", async () => {
    // Three selected; one was cancelled since the queue last refreshed, so
    // storage moves two.
    storage.batchUpdateOrderStatus.mockResolvedValue(2);
    const res = await send("POST", "/api/orders/batch", { orderIds: ["o1", "o2", "o3"], status: "served" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ updated: 2, skipped: 1 });
    expect(storage.batchUpdateOrderStatus).toHaveBeenCalledWith(["o1", "o2", "o3"], "served");
  });

  it("counts a repeated id once", async () => {
    storage.batchUpdateOrderStatus.mockResolvedValue(1);
    const res = await send("POST", "/api/orders/batch", { orderIds: ["o1", "o1"], status: "in_progress" });
    expect(await res.json()).toEqual({ updated: 1, skipped: 0 });
    expect(storage.batchUpdateOrderStatus).toHaveBeenCalledWith(["o1"], "in_progress");
  });

  it.each([
    ["cancelling in bulk", { orderIds: ["o1"], status: "cancelled" }],
    ["moving back to requested", { orderIds: ["o1"], status: "requested" }],
    ["an empty selection", { orderIds: [], status: "served" }],
    ["a missing status", { orderIds: ["o1"] }],
  ])("refuses %s", async (_label, body) => {
    const res = await send("POST", "/api/orders/batch", body);
    expect(res.status).toBe(400);
    expect(storage.batchUpdateOrderStatus).not.toHaveBeenCalled();
  });
});

describe("DELETE /api/orders/served", () => {
  it("needs a signed-in bartender", async () => {
    const res = await send("DELETE", "/api/orders/served", undefined, {});
    expect(res.status).toBe(401);
    expect(storage.clearServedOrders).not.toHaveBeenCalled();
  });

  it("hides served orders instead of deleting them, and says how many", async () => {
    storage.clearServedOrders.mockResolvedValue(3);
    const res = await send("DELETE", "/api/orders/served");
    expect(res.status).toBe(200);
    // "deleted" is the old name for the same number, kept for open tabs.
    expect(await res.json()).toEqual({ cleared: 3, deleted: 3 });
    expect(storage.clearServedOrders).toHaveBeenCalledTimes(1);
    expect(storage.deleteServedOrders).not.toHaveBeenCalled();
  });
});
