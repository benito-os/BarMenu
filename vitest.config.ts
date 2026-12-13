import { defineConfig } from "vitest/config";
import path from "path";

// Standalone on purpose: vite.config.ts loads the Replit dev plugins and
// roots the project at client/. Tests run in node and must not need
// DATABASE_URL (mock ./storage; never let server/db.ts load).
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "client", "src"),
      "@shared": path.resolve(import.meta.dirname, "shared"),
      "@assets": path.resolve(import.meta.dirname, "attached_assets"),
    },
  },
  test: {
    environment: "node",
    include: ["server/**/*.test.ts", "shared/**/*.test.ts", "client/src/**/*.test.ts"],
  },
});
