// Upload-request and object-serving routes over a real socket. Storage is
// mocked: the real service talks to Replit's object storage.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { Readable } from "stream";

const service = vi.hoisted(() => ({
  getObjectEntityUploadURL: vi.fn(),
  normalizeObjectEntityPath: vi.fn(),
  getObjectEntityFile: vi.fn(),
}));

// Keep the real downloadObject (it is what sets the headers); replace the
// calls that need the storage service.
vi.mock("./objectAcl", () => ({ getObjectAclPolicy: async () => ({ visibility: "public" }) }));
vi.mock("./objectStorage", async (importOriginal) => {
  const real = await importOriginal<typeof import("./objectStorage")>();
  class FakeService extends real.ObjectStorageService {
    getObjectEntityUploadURL = service.getObjectEntityUploadURL;
    normalizeObjectEntityPath = service.normalizeObjectEntityPath;
    getObjectEntityFile = service.getObjectEntityFile;
  }
  return { ...real, ObjectStorageService: FakeService };
});

const storedFile = (contentType: string, body: string) => ({
  getMetadata: async () => [{ contentType, size: Buffer.byteLength(body) }],
  createReadStream: () => Readable.from([Buffer.from(body)]),
});

let server: Server;
let base: string;
const requestUrl = (body: unknown, owner = true) =>
  fetch(`${base}/api/uploads/request-url`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(owner ? { "x-test-owner": "1" } : {}) },
    body: JSON.stringify(body),
  });

beforeAll(async () => {
  const { registerObjectStorageRoutes } = await import("./routes");
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).session = { isAuthenticated: req.headers["x-test-owner"] === "1" };
    next();
  });
  registerObjectStorageRoutes(app);
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  vi.clearAllMocks();
  service.getObjectEntityUploadURL.mockResolvedValue("https://storage.example/signed");
  service.normalizeObjectEntityPath.mockReturnValue("/objects/uploads/abc");
});

describe("POST /api/uploads/request-url", () => {
  const ok = { name: "hero.png", size: 2048, contentType: "image/png" };

  it("gives the signed-in owner an upload URL for an image", async () => {
    const res = await requestUrl(ok);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ uploadURL: "https://storage.example/signed", objectPath: "/objects/uploads/abc" });
  });

  it("needs a session", async () => {
    expect((await requestUrl(ok, false)).status).toBe(401);
    expect(service.getObjectEntityUploadURL).not.toHaveBeenCalled();
  });

  it.each([
    ["no size", { ...ok, size: undefined }],
    ["size 0", { ...ok, size: 0 }],
    ["a size given as text", { ...ok, size: "2048" }],
    ["a size over 10 MB", { ...ok, size: 10 * 1024 * 1024 + 1 }],
    ["a type that is not an image", { ...ok, contentType: "text/html" }],
    ["SVG", { ...ok, contentType: "image/svg+xml" }],
    ["a type given as a list", { ...ok, contentType: ["image/png"] }],
    ["no name", { ...ok, name: "" }],
  ])("refuses %s and signs nothing", async (_label, body) => {
    const res = await requestUrl(body);
    expect(res.status).toBe(400);
    expect(service.getObjectEntityUploadURL).not.toHaveBeenCalled();
  });
});

describe("GET /objects/*", () => {
  it("serves a stored image as that image", async () => {
    service.getObjectEntityFile.mockResolvedValue(storedFile("image/png", "PNGDATA"));
    const res = await fetch(`${base}/objects/uploads/abc`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-disposition")).toBe("inline");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await res.text()).toBe("PNGDATA");
  });

  it("serves a file stored as HTML or script as a plain download, never as a page", async () => {
    for (const type of ["text/html", "application/javascript", "image/svg+xml"]) {
      service.getObjectEntityFile.mockResolvedValue(storedFile(type, "<script>alert(1)</script>"));
      const res = await fetch(`${base}/objects/uploads/abc`);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/octet-stream");
      expect(res.headers.get("content-disposition")).toBe("attachment");
      expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    }
  });

  it("answers 404 for a missing object without logging an error", async () => {
    const { ObjectNotFoundError } = await import("./objectStorage");
    service.getObjectEntityFile.mockRejectedValue(new ObjectNotFoundError());
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await fetch(`${base}/objects/uploads/nope`);
    expect(res.status).toBe(404);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
