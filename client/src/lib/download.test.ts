import { describe, expect, it } from "vitest";
import { filenameFromContentDisposition } from "./download";

const name = (header: string | null) => filenameFromContentDisposition(header, "fallback.csv");

describe("filenameFromContentDisposition", () => {
  it("reads an unquoted filename", () => {
    expect(name("attachment; filename=menus_export.csv")).toBe("menus_export.csv");
  });

  it("reads a quoted filename, semicolons and spaces included", () => {
    expect(name('attachment; filename="my menus; v2.csv"; size=4')).toBe("my menus; v2.csv");
  });

  it("falls back when the header or the filename is missing", () => {
    expect(name(null)).toBe("fallback.csv");
    expect(name("attachment")).toBe("fallback.csv");
    expect(name('attachment; filename=""')).toBe("fallback.csv");
  });

  it("never returns a path", () => {
    expect(name('attachment; filename="../../etc/passwd"')).toBe("passwd");
    expect(name("attachment; filename=C:\\temp\\x.csv")).toBe("x.csv");
    expect(name('attachment; filename=".."')).toBe("fallback.csv");
    expect(name("attachment; filename=dir/")).toBe("fallback.csv");
  });
});
