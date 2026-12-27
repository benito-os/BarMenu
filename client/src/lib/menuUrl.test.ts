import { describe, expect, it } from "vitest";
import { menuAbsoluteUrl, menuDisplayPath, menuPath, slugFromPathname } from "./menuUrl";

const SLUGS = ["late-harvest", "50% off", "a b", "café", "fish&chips", "50%20", "100%"];

describe("menu URLs", () => {
  it("encodes the slug", () => {
    expect(menuPath("late-harvest")).toBe("/menu/late-harvest");
    expect(menuPath("50% off")).toBe("/menu/50%25%20off");
    expect(menuPath("a b")).toBe("/menu/a%20b");
    expect(menuPath("café")).toBe("/menu/caf%C3%A9");
    expect(menuAbsoluteUrl("https://bar.example", "a b")).toBe("https://bar.example/menu/a%20b");
  });

  it("gets every slug back from the path it built", () => {
    for (const slug of SLUGS) expect(slugFromPathname(menuPath(slug))).toBe(slug);
  });

  it("accepts a trailing slash and a hand-typed path with a lone percent", () => {
    expect(slugFromPathname("/menu/a%20b/")).toBe("a b");
    // What a browser makes of a typed or previously printed "/menu/50% off".
    expect(slugFromPathname("/menu/50%%20off")).toBe("50% off");
  });

  it("returns an undecodable segment as it is, and nothing for other paths", () => {
    expect(slugFromPathname("/menu/%FF")).toBe("%FF");
    expect(slugFromPathname("/about")).toBeUndefined();
  });

  it("keeps the printed label readable and typeable", () => {
    expect(menuDisplayPath("café")).toBe("/menu/café");
    expect(menuDisplayPath("50%20")).toBe("/menu/50%2520");
  });
});
