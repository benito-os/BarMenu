// DatabaseStorage against a stand-in for the query builder. ./db is replaced,
// so server/db.ts is never loaded and nothing connects to a database. These
// check what is asked of the database, not what Postgres does with it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { drinks } from "@shared/schema";

const fake = vi.hoisted(() => {
  const state = {
    rows: [] as unknown[],
    set: undefined as Record<string, unknown> | undefined,
    orderBy: [] as unknown[],
  };
  // Every builder method returns the chain; awaiting it yields state.rows.
  const chain: any = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === "then") return (resolve: (v: unknown) => unknown) => resolve(state.rows);
        return (...args: unknown[]) => {
          if (prop === "set") state.set = args[0] as Record<string, unknown>;
          if (prop === "orderBy") state.orderBy = args;
          return chain;
        };
      },
    },
  );
  const db = {
    select: () => chain,
    update: () => chain,
    delete: () => chain,
    transaction: async (fn: (tx: unknown) => unknown) => fn(db),
  };
  return { state, db };
});

vi.mock("./db", () => ({ db: fake.db }));

const { storage } = await import("./storage");

beforeEach(() => {
  fake.state.rows = [];
  fake.state.set = undefined;
  fake.state.orderBy = [];
});

describe("completedAt", () => {
  it.each(["served", "cancelled"])("is set when one order is %s", async (status) => {
    await storage.updateOrderStatus("o1", status);
    expect(fake.state.set).toMatchObject({ status, completedAt: expect.any(Date) });
  });

  it.each(["served", "cancelled"])("is set when a batch is %s", async (status) => {
    await storage.batchUpdateOrderStatus(["o1"], status);
    expect(fake.state.set).toMatchObject({ status, completedAt: expect.any(Date) });
  });

  it("is not set when an order is started", async () => {
    await storage.updateOrderStatus("o1", "in_progress");
    expect(fake.state.set).toStrictEqual({ status: "in_progress" });
  });
});

describe.each([
  ["deleteMenu", "MENU_NOT_FOUND"],
  ["deleteIngredient", "INGREDIENT_NOT_FOUND"],
] as const)("%s", (method, code) => {
  it("resolves when a row was deleted", async () => {
    fake.state.rows = [{ id: "x1" }];
    await expect(storage[method]("x1")).resolves.toBeUndefined();
  });

  it("refuses with a 404 when there was nothing to delete", async () => {
    await expect(storage[method]("gone")).rejects.toMatchObject({ options: { status: 404, code } });
  });
});

it("duplicating a missing menu reports MENU_NOT_FOUND", async () => {
  await expect(storage.duplicateMenu("gone")).rejects.toMatchObject({
    options: { status: 404, code: "MENU_NOT_FOUND" },
  });
});

it("orders drinks by section and position, then name and id to break ties", async () => {
  await storage.getDrinksWithAvailability("m1");
  expect(fake.state.orderBy).toHaveLength(4);
  [drinks.section, drinks.sortOrder, drinks.name, drinks.id].forEach((column, i) => {
    expect(fake.state.orderBy[i]).toBe(column);
  });
});
