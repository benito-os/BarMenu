import { describe, expect, it } from "vitest";
import { MAX_UPLOAD_BYTES, objectServeHeaders, uploadSizeProblem } from "./serve-headers";

const serve = (storedContentType: string | undefined | null) =>
  objectServeHeaders({ storedContentType, size: 1234, isPublic: true, cacheTtlSec: 3600 });

describe("objectServeHeaders", () => {
  it.each(["image/jpeg", "image/png", "image/gif", "image/webp", "IMAGE/PNG", "image/png; charset=binary"])(
    "serves %s inline as an image",
    (type) => {
      const headers = serve(type);
      expect(headers["Content-Type"]).toBe(type.split(";")[0].toLowerCase());
      expect(headers["Content-Disposition"]).toBe("inline");
    },
  );

  it.each(["text/html", "application/javascript", "image/svg+xml", "text/css", "application/pdf", "", undefined, null])(
    "serves %s as a download of unknown bytes",
    (type) => {
      const headers = serve(type);
      expect(headers["Content-Type"]).toBe("application/octet-stream");
      expect(headers["Content-Disposition"]).toBe("attachment");
    },
  );

  it("always forbids type guessing and anything active, and keeps length and caching", () => {
    for (const type of ["image/png", "text/html"]) {
      const headers = serve(type);
      expect(headers["X-Content-Type-Options"]).toBe("nosniff");
      expect(headers["Content-Security-Policy"]).toBe("default-src 'none'; sandbox");
      expect(headers["Content-Length"]).toBe("1234");
      expect(headers["Cache-Control"]).toBe("public, max-age=3600");
    }
    expect(objectServeHeaders({ storedContentType: "image/png", size: undefined, isPublic: false, cacheTtlSec: 60 })).toMatchObject({
      "Cache-Control": "private, max-age=60",
    });
  });
});

describe("uploadSizeProblem", () => {
  it("accepts a real size up to 10 MB", () => {
    expect(uploadSizeProblem(1)).toBeNull();
    expect(uploadSizeProblem(MAX_UPLOAD_BYTES)).toBeNull();
  });

  it("refuses a size over the limit", () => {
    expect(uploadSizeProblem(MAX_UPLOAD_BYTES + 1)).toBe("File too large. Maximum size: 10MB");
  });

  it("refuses a missing, zero, negative or non-numeric size (these used to skip the limit)", () => {
    for (const bad of [undefined, null, 0, -5, "12345", "big", Number.NaN, Number.POSITIVE_INFINITY, {}]) {
      expect(uploadSizeProblem(bad)).toMatch(/Missing or invalid field: size/);
    }
  });
});
