/**
 * Menu URLs. A slug may contain "%", spaces or any character other than
 * "/", "?" and "#", so it is encoded wherever it becomes part of a URL.
 */
export function encodeSlug(slug: string): string {
  return encodeURIComponent(slug);
}

export function menuPath(slug: string): string {
  return `/menu/${encodeSlug(slug)}`;
}

export function menuAbsoluteUrl(origin: string, slug: string): string {
  return `${origin}${menuPath(slug)}`;
}

/**
 * The path as printed text for someone to type. The browser encodes spaces and
 * accents itself; only "%" has to be written encoded.
 */
export function menuDisplayPath(slug: string): string {
  return `/menu/${slug.replace(/%/g, "%25")}`;
}

/**
 * The slug in a guest page's `location.pathname`. wouter's route param is not
 * used for this: it has been through `decodeURI`, which leaves "%26" and the
 * like encoded and cannot be told apart from a literal "%26" in a slug.
 */
export function slugFromPathname(pathname: string): string | undefined {
  const segment = pathname.match(/^\/menu\/([^/]+)\/?$/i)?.[1];
  if (segment === undefined) return undefined;
  try {
    // A "%" not followed by two hex digits is a literal percent sign.
    return decodeURIComponent(segment.replace(/%(?![0-9a-f]{2})/gi, "%25"));
  } catch {
    return segment;
  }
}
