import { describe, it, expect } from "vitest";
import { qrColors, contrastRatio, QR_MIN_CONTRAST } from "./qrColors";

const SAFE = { fg: "#1a1a1a", bg: "#ffffff" };

describe("contrastRatio", () => {
  it("black on white is 21", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#fff", "#000")).toBeCloseTo(21, 5);
  });
  it("#777 on white is about 4.48", () => {
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
  it("is null for unparseable input", () => {
    expect(contrastRatio("red", "#fff")).toBeNull();
  });
});

describe("qrColors", () => {
  it("keeps dark on light", () => {
    expect(qrColors("#1e3a5f", "#f0f9ff")).toEqual({ fg: "#1e3a5f", bg: "#f0f9ff", adjusted: false });
  });
  it("falls back for light on dark (inverted)", () => {
    expect(qrColors("#f5e6c8", "#1a1a2e")).toEqual({ ...SAFE, adjusted: true });
  });
  it("falls back for low contrast gold on white", () => {
    expect(qrColors("#c9a227", "#ffffff")).toEqual({ ...SAFE, adjusted: true });
  });
  it("uses defaults for missing values without flagging adjusted", () => {
    expect(qrColors(null, undefined)).toEqual({ ...SAFE, adjusted: false });
    expect(qrColors("", "")).toEqual({ ...SAFE, adjusted: false });
  });
  it("uses one valid colour with the default for the other", () => {
    expect(qrColors("#000", null)).toEqual({ fg: "#000", bg: "#ffffff", adjusted: false });
    expect(qrColors(null, "#fef3c7")).toEqual({ fg: "#1a1a1a", bg: "#fef3c7", adjusted: false });
  });
  it("treats invalid hex as missing", () => {
    expect(qrColors("not-a-colour", "#12345")).toEqual({ ...SAFE, adjusted: false });
    expect(qrColors("#ggg", "#ffffff")).toEqual({ ...SAFE, adjusted: false });
  });
  it("accepts shorthand, uppercase and whitespace", () => {
    expect(qrColors("  #A00 ", " #FFF").adjusted).toBe(false);
    expect(qrColors("  #A00 ", " #FFF").fg).toBe("#A00");
  });
  it("rejects a dark accent that is darker but too close to a dark background", () => {
    expect(qrColors("#222222", "#444444").adjusted).toBe(true);
  });
  it("threshold: #777 on white (4.48) kept, #888 on white (3.54) rejected", () => {
    expect(QR_MIN_CONTRAST).toBe(4);
    expect(qrColors("#777777", "#ffffff").adjusted).toBe(false);
    expect(qrColors("#888888", "#ffffff").adjusted).toBe(true);
  });
  it("exactly at the threshold is kept", () => {
    // find a grey whose ratio on white is just above 4, and one just below
    const ratio = (g: number) => contrastRatio(`#${g.toString(16).padStart(2, "0").repeat(3)}`, "#ffffff")!;
    let g = 0x80;
    while (ratio(g) >= QR_MIN_CONTRAST) g++;
    const below = `#${g.toString(16).repeat(3)}`;
    const above = `#${(g - 1).toString(16).repeat(3)}`;
    expect(qrColors(above, "#fff").adjusted).toBe(false);
    expect(qrColors(below, "#fff").adjusted).toBe(true);
  });
});
