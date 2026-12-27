// Login and logout over a real socket. The session is a stand-in object with
// the same regenerate/save/destroy methods express-session provides, so the
// test can see which of them the routes call and in what order.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

vi.mock("./storage", () => ({ storage: {} }));
vi.mock("./replit_integrations/object_storage", () => ({
  registerObjectStorageRoutes: () => {},
}));

const PASSWORD = "test-only-password";
let server: Server;
let base: string;
let events: string[];
let sessions: Array<{ id: number; isAuthenticated?: boolean }>;

const makeSession = (req: any) => {
  const session: any = { id: sessions.length + 1 };
  session.regenerate = (done: (err?: unknown) => void) => {
    events.push("regenerate");
    req.session = makeSession(req);
    done();
  };
  session.save = (done: (err?: unknown) => void) => {
    events.push(`save(authenticated=${session.isAuthenticated === true})`);
    done();
  };
  session.destroy = (done: (err?: unknown) => void) => {
    events.push("destroy");
    done();
  };
  sessions.push(session);
  return session;
};

const post = (path: string, body: unknown) =>
  fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

beforeAll(async () => {
  process.env.DASHBOARD_PASSWORD = PASSWORD; // read once when the routes register
  const { registerRoutes } = await import("./routes");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = makeSession(req);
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
  events = [];
  sessions = [];
});

describe("POST /api/auth/login", () => {
  it("starts a new session, then marks that one signed in and saves it", async () => {
    const res = await post("/api/auth/login", { username: "admin", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(events).toEqual(["regenerate", "save(authenticated=true)"]);
    // The session the request arrived with is not the one that was signed in.
    expect(sessions).toHaveLength(2);
    expect(sessions[0].isAuthenticated).toBeUndefined();
    expect(sessions[1].isAuthenticated).toBe(true);
  });

  it("refuses a wrong password or user without touching the session", async () => {
    expect((await post("/api/auth/login", { username: "admin", password: "wrong" })).status).toBe(401);
    expect((await post("/api/auth/login", { username: "root", password: PASSWORD })).status).toBe(401);
    expect(events).toEqual([]);
  });

  it.each([
    ["a number as the password", { username: "admin", password: 12345 }],
    ["an object as the password", { username: "admin", password: { $ne: "" } }],
    ["an array as the username", { username: ["admin"], password: PASSWORD }],
    ["a missing password", { username: "admin" }],
    ["an empty body", {}],
  ])("answers 400, not 500, for %s", async (_label, body) => {
    const res = await post("/api/auth/login", body);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "Username and password are required" });
    expect(events).toEqual([]);
  });
});

describe("POST /api/auth/logout", () => {
  it("destroys the session and tells the browser to drop the cookie", async () => {
    const res = await post("/api/auth/logout", {});
    expect(res.status).toBe(200);
    expect(events).toEqual(["destroy"]);
    const cookie = res.headers.get("set-cookie") ?? "";
    expect(cookie).toMatch(/^connect\.sid=;/);
    expect(cookie).toMatch(/Expires=Thu, 01 Jan 1970/);
  });
});
