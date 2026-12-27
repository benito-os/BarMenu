import { describe, expect, it, vi } from "vitest";
import { menuSlugField } from "@shared/validation";
import { StorageError } from "./errors";
import { copySlugCandidate, retryOnSlugClash } from "./menu-copy";

describe("copySlugCandidate", () => {
  it("tries -copy, then -copy-2, -copy-3", () => {
    expect([1, 2, 3].map((n) => copySlugCandidate("fall", n))).toEqual(["fall-copy", "fall-copy-2", "fall-copy-3"]);
  });

  it("shortens a long slug so the copy is still a valid slug", () => {
    const long = "a".repeat(80);
    for (const n of [1, 2, 12, 1000]) {
      const candidate = copySlugCandidate(long, n);
      expect(candidate.length).toBe(80);
      expect(candidate.endsWith(n === 1 ? "-copy" : `-copy-${n}`)).toBe(true);
      expect(menuSlugField.safeParse(candidate).success).toBe(true);
    }
  });

  it("does not leave a doubled hyphen or half an emoji where it cut", () => {
    expect(copySlugCandidate(`${"a".repeat(74)}-bcdefg`, 1)).toBe(`${"a".repeat(74)}-copy`);
    expect(copySlugCandidate(`${"a".repeat(74)}\u{1F378}bcd`, 1)).toBe(`${"a".repeat(74)}-copy`);
  });
});

describe("retryOnSlugClash", () => {
  const clash = () =>
    Object.assign(new Error("Failed query"), { cause: { code: "23505", constraint: "menus_slug_unique" } });

  it("runs the whole attempt again after a slug clash", async () => {
    const attempt = vi.fn().mockRejectedValueOnce(clash()).mockResolvedValueOnce("copy");
    await expect(retryOnSlugClash(attempt)).resolves.toBe("copy");
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it("gives up after five clashes with a 409 that says what to do", async () => {
    const attempt = vi.fn().mockRejectedValue(clash());
    const error = await retryOnSlugClash(attempt).catch((e) => e);
    expect(attempt).toHaveBeenCalledTimes(5);
    expect(error).toBeInstanceOf(StorageError);
    expect(error.message).toBe(
      "Could not find a free slug for the copy. Reload the page and duplicate the menu again.",
    );
    expect(error.options).toMatchObject({ status: 409, code: "MENU_SLUG_TAKEN" });
  });

  it("does not retry any other failure", async () => {
    const other = Object.assign(new Error("db"), { code: "23505", constraint: "menus_pkey" });
    const attempt = vi.fn().mockRejectedValue(other);
    await expect(retryOnSlugClash(attempt)).rejects.toBe(other);
    expect(attempt).toHaveBeenCalledTimes(1);
  });
});
