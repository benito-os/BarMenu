import { afterAll, beforeAll, describe, expect, it } from "vitest";
import compression from "compression";
import express from "express";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "fs";
import { get as httpGet, type Server } from "http";
import type { AddressInfo } from "net";
import { tmpdir } from "os";
import path from "path";
import { mountStatic, shouldCompress, staticCacheControl } from "./static";

describe("staticCacheControl", () => {
  it("marks hashed build assets immutable", () => {
    expect(staticCacheControl("/assets/index-abc123.js")).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(staticCacheControl("assets/style-1.css")).toBe("public, max-age=31536000, immutable");
    expect(staticCacheControl("\\assets\\x.js")).toBe("public, max-age=31536000, immutable");
  });

  it("never caches the HTML shell or unhashed files", () => {
    expect(staticCacheControl("/index.html")).toBe("no-cache");
    expect(staticCacheControl("/")).toBe("no-cache");
    expect(staticCacheControl("/favicon.png")).toBe("no-cache");
    expect(staticCacheControl("/robots.txt")).toBe("no-cache");
  });

  it("does not treat lookalike paths as assets", () => {
    expect(staticCacheControl("/my-assets/x.js")).toBe("no-cache");
    expect(staticCacheControl("/foo/assets/x.js")).toBe("no-cache");
    expect(staticCacheControl("/assetsx.js")).toBe("no-cache");
  });
});

describe("shouldCompress", () => {
  it("compresses text formats", () => {
    expect(shouldCompress("text/html; charset=utf-8")).toBe(true);
    expect(shouldCompress("application/javascript")).toBe(true);
    expect(shouldCompress("application/json; charset=utf-8")).toBe(true);
    expect(shouldCompress("text/css")).toBe(true);
    expect(shouldCompress("image/svg+xml")).toBe(true);
    expect(shouldCompress(undefined)).toBe(true);
  });

  it("skips already-compressed formats", () => {
    expect(shouldCompress("image/png")).toBe(false);
    expect(shouldCompress("image/jpeg")).toBe(false);
    expect(shouldCompress("image/webp")).toBe(false);
    expect(shouldCompress("font/woff2")).toBe(false);
    expect(shouldCompress("video/mp4")).toBe(false);
    expect(shouldCompress("application/zip")).toBe(false);
  });
});

describe("mountStatic", () => {
  let dir: string;
  let server: Server;
  let base: string;
  const big = "console.log('x');\n".repeat(400); // ~7 KB, over the compression threshold

  beforeAll(async () => {
    dir = mkdtempSync(path.join(tmpdir(), "barflores-static-"));
    mkdirSync(path.join(dir, "assets"));
    writeFileSync(path.join(dir, "index.html"), "<!doctype html><title>shell</title>");
    writeFileSync(path.join(dir, "favicon.png"), Buffer.alloc(2048, 7));
    writeFileSync(path.join(dir, "assets", "index-abc123.js"), big);

    const app = express();
    app.use(
      compression({
        threshold: 1024,
        filter: (req, res) => shouldCompress(res.getHeader("Content-Type")) && compression.filter(req, res),
      }),
    );
    mountStatic(app, dir);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, "127.0.0.1", () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    rmSync(dir, { recursive: true, force: true });
  });

  const get = (url: string) => fetch(base + url, { headers: { "accept-encoding": "gzip" } });

  it("serves hashed assets immutable and compressed", async () => {
    const res = await get("/assets/index-abc123.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(res.headers.get("content-encoding")).toBe("gzip");
    expect(await res.text()).toBe(big);
  });

  it("serves the shell with no-cache at / and at client-side routes", async () => {
    for (const url of ["/", "/index.html", "/dashboard/inventory", "/menu/some-slug"]) {
      const res = await get(url);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toBe("no-cache");
      expect(await res.text()).toContain("<title>shell</title>");
    }
  });

  it("revalidates the shell with a 304 when it has not changed", async () => {
    const first = await get("/");
    const etag = first.headers.get("etag");
    expect(etag).toBeTruthy();
    expect(first.headers.get("content-type")).toMatch(/^text\/html/);
    // http.get, not fetch: fetch adds "Cache-Control: no-cache" to any request
    // that carries If-None-Match, which (correctly) forces a full answer.
    const status = await new Promise<number>((resolve, reject) => {
      httpGet(base + "/dashboard", { headers: { "if-none-match": etag! } }, (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      }).on("error", reject);
    });
    expect(status).toBe(304);
  });

  it("does not cache or compress unhashed images", async () => {
    const res = await get("/favicon.png");
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(res.headers.get("content-encoding")).toBeNull();
  });

  it("answers 404, not the shell, for a missing hashed asset", async () => {
    const res = await get("/assets/index-gone999.js?v=1");
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-cache");
    expect(await res.text()).not.toContain("<title>");
  });
});
