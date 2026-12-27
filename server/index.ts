import express, { type Request, Response, NextFunction } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { pool } from "./db";
import compression from "compression";
import { securityHeaders } from "./security-headers";
import { installBodyParsers } from "./body-parsers";
import { shouldCompress } from "./static";
import { startupWarnings } from "./startup-checks";

const app = express();
app.disable("x-powered-by");

// Replit puts exactly one proxy in front of the app in every environment (the workspace preview too), so req.ip
// is the real client only with trust proxy = 1. Without it every visitor shares one rate-limit bucket.
app.set("trust proxy", 1);

// Security headers first, so every answer carries them (server/security-headers.ts).
app.use(securityHeaders());

// Compress text answers (HTML, JS, CSS, JSON) over 1 KB. Images and fonts are
// already compressed, so the filter skips them.
app.use(
  compression({
    threshold: 1024,
    filter: (req, res) => shouldCompress(res.getHeader("Content-Type")) && compression.filter(req, res),
  }),
);

declare module 'http' {
  interface IncomingMessage {
    rawBody: unknown
  }
}

declare module 'express-session' {
  interface SessionData {
    isAuthenticated?: boolean;
  }
}

// Body parsers must come before session middleware.
// 2MB limit is sized for CSV imports (the largest legitimate payload); the
// csvImportSchema in shared/validation enforces the same ceiling at the
// application layer with a clean error message.
installBodyParsers(app);

// In production, secrets must be set in Replit Secrets — fail fast at boot
// rather than silently running with hardcoded defaults.
if (process.env.NODE_ENV === "production") {
  if (!process.env.SESSION_SECRET) {
    throw new Error(
      "SESSION_SECRET must be set in production (configure it in Replit Secrets)",
    );
  }
  if (!process.env.DASHBOARD_PASSWORD) {
    throw new Error(
      "DASHBOARD_PASSWORD must be set in production (configure it in Replit Secrets)",
    );
  }
}

// Weak but working configuration: say so once in the log (server/startup-checks.ts).
for (const warning of startupWarnings(process.env)) {
  console.warn(`[config] ${warning}`);
}

// Session setup for dashboard authentication (after body parsers).
// Sessions are persisted in Postgres (via connect-pg-simple) so they survive
// Replit container restarts. The "session" table is created on first run.
const PgSession = connectPgSimple(session);

app.use(session({
  store: new PgSession({
    pool,
    tableName: "session",
    createTableIfMissing: true,
    // Prune expired rows every 15 minutes. Default is on, but making it
    // explicit so future changes don't accidentally disable cleanup.
    pruneSessionInterval: 60 * 15,
  }),
  secret: process.env.SESSION_SECRET || "dev-secret-change-in-production",
  resave: false,
  saveUninitialized: false,
  cookie: {
    secure: process.env.NODE_ENV === "production",
    httpOnly: true,
    maxAge: 1000 * 60 * 60 * 24 * 7, // 7 days
    // "lax" is sufficient because the dashboard and the API are same-origin.
    // "none" was wider than needed and only meaningful for cross-site requests
    // we don't make.
    sameSite: "lax",
  }
}));

// Request logger. Logs method/path/status/duration only — response bodies are
// not captured because they leak sensitive data (session info, order details,
// settings) into logs and can be retrieved from the response in a debugger if
// needed.
app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;

  res.on("finish", () => {
    if (path.startsWith("/api")) {
      const duration = Date.now() - start;
      log(`${req.method} ${path} ${res.statusCode} in ${duration}ms`);
    }
  });

  next();
});

(async () => {
  const server = await registerRoutes(app);

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Error middleware must come after Vite/static serving
  app.use((err: any, req: Request, res: Response, next: NextFunction) => {
    const raw = Number(err?.status ?? err?.statusCode);
    const status = Number.isInteger(raw) && raw >= 400 && raw <= 599 ? raw : 500;
    // Only errors marked for the caller (http-errors `expose`: body-parser, express) keep their message. A 500's
    // message can carry SQL and bound values; another library's 4xx can carry ids. Raw request bodies
    // (err.body, set by body-parser) are never logged.
    const exposed = status < 500 && err?.expose === true;
    log(`error status=${status} path=${req.path} type=${err?.type ?? err?.name ?? "unknown"}${status >= 500 ? ` stack=${err?.stack || "<no-stack>"}` : ""}`);

    if (res.headersSent) {
      return next(err);
    }

    if (status >= 500) {
      return res.status(status).json({ message: "Internal Server Error" });
    }
    res.status(status).json({ message: exposed ? err?.message || "Bad Request" : "Request failed" });
  });

  // ALWAYS serve the app on the port specified in the environment variable PORT
  // Other ports are firewalled. Default to 5000 if not specified.
  // this serves both the API and the client.
  // It is the only port that is not firewalled.
  const port = parseInt(process.env.PORT || '5000', 10);
  server.listen({
    port,
    host: "0.0.0.0",
    reusePort: true,
  }, () => {
    log(`serving on port ${port}`);
  });
})();
