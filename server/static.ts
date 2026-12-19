/**
 * Static-file serving for the production build: cache headers, the compression
 * filter, and the SPA fallback. Kept free of vite and db imports so it can be
 * tested without either.
 */
import express, { type Express } from "express";
import fs from "fs";
import path from "path";

const IMMUTABLE = "public, max-age=31536000, immutable";
const NO_CACHE = "no-cache";

/**
 * Cache-Control for a file served from the client build.
 * `urlPath` is the URL path relative to the site root, e.g. "/assets/index-abc123.js".
 * Vite content-hashes everything under /assets/, so those can be cached for a
 * year. Everything else (index.html, favicon, robots.txt, unhashed images)
 * must revalidate, otherwise a deploy strands open tabs on a stale shell that
 * points at chunk files that no longer exist.
 */
export function staticCacheControl(urlPath: string): string {
  const normalized = "/" + urlPath.replace(/\\/g, "/").replace(/^\/+/, "");
  return normalized.startsWith("/assets/") ? IMMUTABLE : NO_CACHE;
}

/**
 * Should a response with this Content-Type be gzip/br compressed?
 * Skips formats that are already compressed: raster images (but not SVG,
 * which is text), woff2/woff fonts, video/audio, archives.
 */
export function shouldCompress(contentType: string | number | string[] | undefined): boolean {
  if (contentType === undefined) return true;
  const type = String(Array.isArray(contentType) ? contentType[0] : contentType)
    .split(";")[0]
    .trim()
    .toLowerCase();
  if (type === "image/svg+xml") return true;
  if (type.startsWith("image/")) return false;
  if (type.startsWith("video/") || type.startsWith("audio/")) return false;
  if (type === "font/woff2" || type === "font/woff" || type === "application/font-woff2") return false;
  if (type === "application/zip" || type === "application/gzip" || type === "application/pdf") return false;
  return true;
}

/** Hashed build output lives under /assets/. */
export function isAssetPath(urlPath: string): boolean {
  return staticCacheControl(urlPath) === IMMUTABLE;
}

/**
 * Serve the client build from `distPath` with an index.html fallback for
 * client-side routes.
 *
 * - Hashed /assets/* files: cached for a year, immutable.
 * - Everything else, including index.html: no-cache, so a deploy never leaves
 *   a browser holding an old shell that points at chunk files that are gone.
 * - A request for a missing /assets/* file answers 404, not the HTML shell. An
 *   open tab from before a deploy asks for its old chunks; answering with HTML
 *   (200) hides that failure behind a MIME-type error.
 */
export function mountStatic(app: Express, distPath: string): void {
  // index: false so "/" goes through the fallback below and gets no-cache too.
  app.use(
    express.static(distPath, {
      index: false,
      setHeaders: (res, filePath) => {
        const urlPath = "/" + path.relative(distPath, filePath).split(path.sep).join("/");
        res.setHeader("Cache-Control", staticCacheControl(urlPath));
      },
    }),
  );

  // The shell is read once at start-up and served from memory: the build does
  // not change while the process runs, and the fallback is the most-hit route
  // (every page load and every client-side route), so it should not touch
  // the disk per request. Express adds an ETag, so revalidation is a 304.
  const shell = fs.readFileSync(path.resolve(distPath, "index.html"));

  app.use("*", (req, res) => {
    res.setHeader("Cache-Control", NO_CACHE);
    if (isAssetPath(req.originalUrl.split("?")[0])) {
      res.status(404).type("text/plain").send("Not found");
      return;
    }
    res.type("html").send(shell);
  });
}
