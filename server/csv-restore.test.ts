// The row builders that let an export be imported back as a restore:
// the id column is honoured, drinks carry their ingredient links, and
// orders carry their status and times. Pure functions, no database.
import { describe, expect, it } from "vitest";
import {
  readDate,
  readIdList,
  readRowId,
  restoreDrinkRow,
  restoreIngredientRow,
  restoreMenuRow,
  restoreOrderRow,
  undoNeutraliseFormula,
} from "./csv-restore";
import { neutraliseFormula } from "./csv";

const ID = "0b9d1c1e-7a52-4c0e-9d53-0f5a8f1f2a11";
const ID2 = "5e0c4d2a-91b7-4b1e-8a3f-6c2d7e9f0b22";

describe("readRowId", () => {
  it("is absent for a blank or missing cell (a template row)", () => {
    expect(readRowId(undefined)).toEqual({ ok: true, value: undefined });
    expect(readRowId("  ")).toEqual({ ok: true, value: undefined });
  });

  it("keeps an exported id, trimmed", () => {
    expect(readRowId(` ${ID} `)).toEqual({ ok: true, value: ID });
    expect(readRowId("menu-1")).toEqual({ ok: true, value: "menu-1" });
  });

  it("refuses an id that could not have come from an export", () => {
    for (const bad of ["a b", "x".repeat(65), "id;drop", "../x", "a,b"]) {
      expect(readRowId(bad).ok).toBe(false);
    }
  });
});

describe("readDate", () => {
  it("is absent when blank", () => {
    expect(readDate("", "createdAt")).toEqual({ ok: true, value: undefined });
  });

  it("reads ISO dates and the long form older exports wrote", () => {
    expect(readDate("2026-12-23T01:02:03.000Z", "requestedAt")).toEqual({
      ok: true,
      value: new Date("2026-12-23T01:02:03.000Z"),
    });
    const old = readDate("Wed Dec 23 2026 01:02:03 GMT+0000 (Coordinated Universal Time)", "createdAt");
    expect(old.ok && old.value?.toISOString()).toBe("2026-12-23T01:02:03.000Z");
  });

  it("names the column when the cell is not a date", () => {
    const bad = readDate("yesterday", "completedAt");
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.error).toContain("completedAt");
  });
});

describe("readIdList", () => {
  it("splits on |, trims, drops blanks and repeats", () => {
    expect(readIdList(` ${ID} | ${ID2} ||${ID}`)).toEqual({ ok: true, value: [ID, ID2] });
    expect(readIdList("")).toEqual({ ok: true, value: [] });
    expect(readIdList(undefined)).toEqual({ ok: true, value: [] });
  });

  it("refuses a list with a malformed id", () => {
    expect(readIdList(`${ID}|not an id`).ok).toBe(false);
  });
});

describe("undoNeutraliseFormula", () => {
  it("is the inverse of the export's formula guard", () => {
    for (const text of ["=SUM(A1)", "+1", "-1 ice cube", "@home", "Alex", "'quoted'", "", "it's"]) {
      expect(undoNeutraliseFormula(neutraliseFormula(text))).toBe(text);
    }
  });
});

describe("restoreMenuRow", () => {
  const row = { id: ID, slug: "summer", name: "Summer", isActive: "true", sections: "Stirred|Shaken", createdAt: "2026-06-01T00:00:00.000Z" };

  it("carries the exported id and creation time", () => {
    expect(restoreMenuRow(row)).toMatchObject({
      id: ID,
      slug: "summer",
      name: "Summer",
      isActive: true,
      sections: ["Stirred", "Shaken"],
      createdAt: new Date("2026-06-01T00:00:00.000Z"),
    });
  });

  it("has no id for a template row, so it is created as new", () => {
    const built = restoreMenuRow({ slug: "summer", name: "Summer" });
    expect(typeof built).toBe("object");
    expect((built as { id?: string }).id).toBeUndefined();
  });

  it("still applies the form's rules, and reports a bad id", () => {
    expect(restoreMenuRow({ ...row, slug: "a/b" })).toMatch(/slug/i);
    expect(restoreMenuRow({ ...row, id: "a b" })).toMatch(/id/);
  });
});

describe("restoreIngredientRow", () => {
  it("carries the exported id", () => {
    expect(restoreIngredientRow({ id: ID, name: "Gin", unit: "bottle", onHand: "2", parLevel: "1" })).toMatchObject({
      id: ID,
      name: "Gin",
      onHand: 2,
      parLevel: 1,
    });
  });
});

describe("restoreDrinkRow", () => {
  const row = { id: ID, menuId: ID2, name: "Martini", section: "Stirred", ingredientIds: `${ID}|${ID2}` };

  it("carries the id and the ingredient links", () => {
    expect(restoreDrinkRow(row)).toMatchObject({ id: ID, menuId: ID2, name: "Martini", ingredientIds: [ID, ID2] });
  });

  it("has no links when the column is missing (a file from before this change)", () => {
    const { ingredientIds: _drop, ...old } = row;
    expect(restoreDrinkRow(old)).toMatchObject({ id: ID, ingredientIds: [] });
  });

  it("reports a malformed link", () => {
    expect(restoreDrinkRow({ ...row, ingredientIds: "a b" })).toMatch(/ingredientIds/);
  });
});

describe("restoreOrderRow", () => {
  const row = {
    id: ID,
    drinkId: ID2,
    menuId: ID2,
    guestName: "'=Alex",
    comments: "no ice",
    asMocktail: "false",
    status: "served",
    requestedAt: "2026-12-20T20:00:00.000Z",
    completedAt: "2026-12-20T20:05:00.000Z",
    drinkName: "Martini",
  };

  it("keeps status and times for a row that has an id, and undoes the formula guard", () => {
    expect(restoreOrderRow(row)).toEqual({
      id: ID,
      drinkId: ID2,
      menuId: ID2,
      guestName: "=Alex",
      comments: "no ice",
      asMocktail: false,
      status: "served",
      requestedAt: new Date("2026-12-20T20:00:00.000Z"),
      completedAt: new Date("2026-12-20T20:05:00.000Z"),
      clearedAt: null,
    });
  });

  it("keeps a cleared order cleared, and reads a file without the column as not cleared", () => {
    expect(restoreOrderRow({ ...row, clearedAt: "2026-12-20T23:30:00.000Z" })).toMatchObject({
      status: "served",
      clearedAt: new Date("2026-12-20T23:30:00.000Z"),
    });
    expect(restoreOrderRow({ ...row, clearedAt: "" })).toMatchObject({ clearedAt: null });
    expect(restoreOrderRow({ ...row, clearedAt: "later" })).toMatch(/clearedAt/);
  });

  it("a row without an id is a new order: status and times are ignored", () => {
    const { id: _drop, ...fresh } = row;
    const built = restoreOrderRow(fresh);
    expect(built).toEqual({ drinkId: ID2, menuId: ID2, guestName: "=Alex", comments: "no ice", asMocktail: false });
  });

  it("refuses an unknown status, a bad date, or text over the order form's limits", () => {
    expect(restoreOrderRow({ ...row, status: "done" })).toMatch(/status/);
    expect(restoreOrderRow({ ...row, requestedAt: "soon" })).toMatch(/requestedAt/);
    expect(restoreOrderRow({ ...row, guestName: "x".repeat(81) })).toEqual(expect.any(String));
  });

  it("needs a request time when it restores history", () => {
    expect(restoreOrderRow({ ...row, requestedAt: "" })).toMatch(/requestedAt/);
  });

  it("blank status on a row with an id means requested", () => {
    expect(restoreOrderRow({ ...row, status: "", completedAt: "" })).toMatchObject({ status: "requested", completedAt: null });
  });
});
