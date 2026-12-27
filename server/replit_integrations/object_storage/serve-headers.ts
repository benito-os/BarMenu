/**
 * Response headers for a stored object served from /objects/*. Pure.
 *
 * Uploads go straight from the browser to storage on a signed URL, and that
 * URL does not pin the file's type: whatever Content-Type the uploader sends
 * is what storage records. Serving that type back as-is, from the app's own
 * address, would let a stored HTML or script file run as part of the app.
 *
 * So the stored type is only trusted if it is one of the image types the
 * uploader accepts. Anything else is sent as a download of unknown bytes.
 * Every response also tells the browser not to guess the type and not to
 * run anything in it.
 */
export const SERVED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

export function objectServeHeaders(options: {
  storedContentType: string | undefined | null;
  size: string | number | undefined;
  isPublic: boolean;
  cacheTtlSec: number;
}): Record<string, string> {
  const stored = (options.storedContentType ?? "").split(";")[0].trim().toLowerCase();
  const isImage = (SERVED_IMAGE_TYPES as readonly string[]).includes(stored);

  const headers: Record<string, string> = {
    "Content-Type": isImage ? stored : "application/octet-stream",
    "Content-Disposition": isImage ? "inline" : "attachment",
    "X-Content-Type-Options": "nosniff",
    // An image needs none of this; a file that is not what it claims gets
    // no scripts, no frames and no network access.
    "Content-Security-Policy": "default-src 'none'; sandbox",
    "Cache-Control": `${options.isPublic ? "public" : "private"}, max-age=${options.cacheTtlSec}`,
  };
  if (options.size !== undefined && options.size !== "") headers["Content-Length"] = String(options.size);
  return headers;
}

/** The 10 MB limit and what counts as a usable `size` in an upload request. */
export const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;

export function uploadSizeProblem(size: unknown): string | null {
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) {
    return "Missing or invalid field: size (the file's size in bytes)";
  }
  if (size > MAX_UPLOAD_BYTES) return "File too large. Maximum size: 10MB";
  return null;
}
