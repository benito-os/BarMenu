export const QR_DEFAULT_FG = "#1a1a1a";
export const QR_DEFAULT_BG = "#ffffff";

// QR readers binarise the image, so they need a clearly dark code on a clearly
// light background. WCAG's 4.5:1 is for text legibility; 4:1 is a little
// looser but still rejects the pale/gold-on-white pairs (about 2:1) that fail
// in print, while keeping most deliberately chosen brand colours.
export const QR_MIN_CONTRAST = 4;

function parseHex(value: string | null | undefined): [number, number, number] | null {
  if (typeof value !== "string") return null;
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(value.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
}

function luminance([r, g, b]: [number, number, number]): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** WCAG contrast ratio (1 to 21) between two #rgb/#rrggbb colours, or null if either is unparseable. */
export function contrastRatio(a: string, b: string): number | null {
  const ca = parseHex(a);
  const cb = parseHex(b);
  if (!ca || !cb) return null;
  const la = luminance(ca);
  const lb = luminance(cb);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/**
 * Turn a menu's theme colours into QR colours. The menu's colours are used
 * only when the foreground is darker than the background and contrast is at
 * least QR_MIN_CONTRAST; otherwise the safe defaults are returned and
 * `adjusted` is true. Missing or unparseable colours count as absent.
 */
export function qrColors(
  accent: string | null | undefined,
  background: string | null | undefined,
): { fg: string; bg: string; adjusted: boolean } {
  const fgRgb = parseHex(accent);
  const bgRgb = parseHex(background);
  const fg = fgRgb ? (accent as string).trim() : QR_DEFAULT_FG;
  const bg = bgRgb ? (background as string).trim() : QR_DEFAULT_BG;

  const ratio = contrastRatio(fg, bg);
  const ok =
    ratio !== null &&
    ratio >= QR_MIN_CONTRAST &&
    luminance(parseHex(fg)!) < luminance(parseHex(bg)!);
  if (ok) return { fg, bg, adjusted: false };
  return { fg: QR_DEFAULT_FG, bg: QR_DEFAULT_BG, adjusted: fg !== QR_DEFAULT_FG || bg !== QR_DEFAULT_BG };
}
