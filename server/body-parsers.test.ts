import { afterAll, beforeAll, describe, expect, it } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { installBodyParsers } from "./body-parsers";

let server: Server;
let base: string;

beforeAll(async () => {
  const app = express();
  installBodyParsers(app);
  app.post("/echo", (req, res) => {
    res.json({ body: req.body ?? null, rawBytes: Buffer.isBuffer((req as any).rawBody) ? (req as any).rawBody.length : 0 });
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

const post = (contentType: string, body: string) =>
  fetch(`${base}/echo`, { method: "POST", headers: { "content-type": contentType }, body });

describe("installBodyParsers", () => {
  it("parses JSON and keeps the raw bytes", async () => {
    const sent = '{"name":"Fall","slug":"fall"}';
    const res = await post("application/json", sent);
    expect(await res.json()).toEqual({ body: { name: "Fall", slug: "fall" }, rawBytes: Buffer.byteLength(sent) });
  });

  it("does not parse a form post, so an HTML form cannot supply a body", async () => {
    const res = await post("application/x-www-form-urlencoded", "name=Fall&slug=fall");
    const { body } = (await res.json()) as { body: unknown };
    expect(body === null || (typeof body === "object" && Object.keys(body as object).length === 0)).toBe(true);
  });

  it("does not parse text/plain either (the other content type a form can send)", async () => {
    const res = await post("text/plain", '{"name":"Fall","slug":"fall"}');
    const { body } = (await res.json()) as { body: unknown };
    expect(body === null || (typeof body === "object" && Object.keys(body as object).length === 0)).toBe(true);
  });

  it("refuses a JSON body over 2 MB", async () => {
    const res = await post("application/json", JSON.stringify({ csv: "x".repeat(2 * 1024 * 1024 + 10) }));
    expect(res.status).toBe(413);
  });
});
