import { describe, expect, it } from "vitest";
import { MAX_CSV_CHARS, escapeCSV, parseCSV, rowToObject, toCSVRow } from "./csv";

describe("escapeCSV / toCSVRow", () => {
  it("leaves plain values alone and turns null/undefined into empty", () => {
    expect(toCSVRow(["Negroni", 3, true, null, undefined])).toBe("Negroni,3,true,,");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(escapeCSV("gin, vermouth")).toBe('"gin, vermouth"');
    expect(escapeCSV('the "house" pour')).toBe('"the ""house"" pour"');
    expect(escapeCSV("stir\nstrain")).toBe('"stir\nstrain"');
    expect(escapeCSV("stir\rstrain")).toBe('"stir\rstrain"');
  });
});

describe("parseCSV", () => {
  it("reads headers and rows, dropping the (REQUIRED) marker", () => {
    const parsed = parseCSV("name (REQUIRED),category,onHand\nCampari,Liqueurs,2\nRye,Spirits,1");
    expect(parsed).toEqual({
      headers: ["name", "category", "onHand"],
      rows: [
        ["Campari", "Liqueurs", "2"],
        ["Rye", "Spirits", "1"],
      ],
    });
  });

  it("keeps commas and doubled quotes inside quoted fields", () => {
    const { rows } = parseCSV('name,description\n"Old Pal","rye, dry vermouth, ""the red stuff"""');
    expect(rows).toEqual([["Old Pal", 'rye, dry vermouth, "the red stuff"']]);
  });

  it("keeps line breaks inside a quoted field as one field in one row", () => {
    const { rows } = parseCSV('name,recipe,style\n"Martini","2.5 oz gin\n0.5 oz dry vermouth\nStir, strain",Classic\nNegroni,Equal parts,Bitter');
    expect(rows).toEqual([
      ["Martini", "2.5 oz gin\n0.5 oz dry vermouth\nStir, strain", "Classic"],
      ["Negroni", "Equal parts", "Bitter"],
    ]);
  });

  it("handles Windows line endings, inside and outside quotes", () => {
    const { headers, rows } = parseCSV('name,recipe\r\n"Martini","gin\r\nvermouth"\r\nNegroni,equal parts\r\n');
    expect(headers).toEqual(["name", "recipe"]);
    expect(rows).toEqual([
      ["Martini", "gin\r\nvermouth"],
      ["Negroni", "equal parts"],
    ]);
  });

  it("skips blank lines and a trailing newline, but keeps a row of empty cells", () => {
    const { rows } = parseCSV("a,b\n\n1,2\n   \n,\n3,4\n");
    expect(rows).toEqual([["1", "2"], ["", ""], ["3", "4"]]);
  });

  it("ignores the byte-order mark Excel puts at the start", () => {
    const { headers } = parseCSV("\ufeffname (REQUIRED),category\nCampari,Liqueurs");
    expect(headers).toEqual(["name", "category"]);
  });

  it("trims cells", () => {
    expect(parseCSV("a , b\n 1 ,  two words  ").rows).toEqual([["1", "two words"]]);
  });

  it("returns nothing for empty input", () => {
    expect(parseCSV("")).toEqual({ headers: [], rows: [] });
    expect(parseCSV("\n\n  \n")).toEqual({ headers: [], rows: [] });
  });

  it("reports an unclosed quote with the line it opened on", () => {
    const parsed = parseCSV('name,recipe\nMartini,"gin\nvermouth\nNegroni,equal parts');
    expect(parsed.error).toMatch(/quote opened on line 2 is never closed/);
    expect(parsed.error).toMatch(/Add the closing "/);
  });

  it("refuses text over the size limit, and anything that is not text", () => {
    expect(parseCSV("a,b\n" + "x".repeat(MAX_CSV_CHARS)).error).toMatch(/larger than 2 MB/);
    expect(parseCSV("a\n" + "x".repeat(MAX_CSV_CHARS - 2)).error).toBeUndefined();
    expect(parseCSV({ length: 1e12 } as unknown as string).error).toMatch(/must be sent as text/);
  });

  it("round-trips what the exporter writes", () => {
    const original = [
      ["d1", "Martini", "2.5 oz gin\n0.5 oz dry vermouth\nStir, strain", 'Say "dry"'],
      ["d2", "Negroni", "", "Bitter, red"],
    ];
    const csv = [toCSVRow(["id", "name (REQUIRED)", "recipe", "note"]), ...original.map(toCSVRow)].join("\n");
    const parsed = parseCSV(csv);
    expect(parsed.error).toBeUndefined();
    expect(parsed.headers).toEqual(["id", "name", "recipe", "note"]);
    expect(parsed.rows).toEqual(original);
  });
});

describe("rowToObject", () => {
  it("pairs cells with headers and fills missing cells with empty strings", () => {
    expect(rowToObject(["name", "category", "unit"], ["Campari", "Liqueurs"])).toEqual({
      name: "Campari",
      category: "Liqueurs",
      unit: "",
    });
  });
});
