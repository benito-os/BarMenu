import express, { type Express } from "express";

/**
 * Request body parsing for the whole app: JSON only.
 *
 * There is deliberately no form (urlencoded) parser. The client sends JSON
 * for everything, and a form parser lets a plain HTML form on another page
 * reach state-changing routes with a body the server understands. The session
 * cookie's SameSite=Lax already stops that from other sites; leaving the form
 * parser out also stops it from a neighbouring subdomain, where SameSite does
 * not apply.
 *
 * The 2 MB limit is sized for CSV imports, the largest legitimate payload.
 * The raw bytes are kept on req.rawBody for anything that needs to verify a
 * signature.
 */
export function installBodyParsers(app: Express): void {
  app.use(
    express.json({
      limit: "2mb",
      verify: (req, _res, buf) => {
        (req as unknown as { rawBody: unknown }).rawBody = buf;
      },
    }),
  );
}
