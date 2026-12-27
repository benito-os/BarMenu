// Start-up warnings for a weak or half-finished configuration. Pure: takes
// the environment as an object and never returns a secret's value.
import { describe, expect, it } from "vitest";
import { startupWarnings } from "./startup-checks";

const GOOD = {
  NODE_ENV: "production",
  SESSION_SECRET: "s".repeat(48),
  DASHBOARD_PASSWORD: "correct horse battery",
};

describe("startupWarnings", () => {
  it("says nothing for a sound production configuration", () => {
    expect(startupWarnings(GOOD)).toEqual([]);
  });

  it("warns about a short dashboard password and names the fix, without printing it", () => {
    const warnings = startupWarnings({ ...GOOD, DASHBOARD_PASSWORD: "hunter2" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/DASHBOARD_PASSWORD/);
    expect(warnings[0]).toMatch(/12/);
    expect(warnings[0]).not.toContain("hunter2");
  });

  it("warns about a short session secret, without printing it", () => {
    const warnings = startupWarnings({ ...GOOD, SESSION_SECRET: "abc123" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/SESSION_SECRET/);
    expect(warnings[0]).not.toContain("abc123");
  });

  it("warns when a published Replit deployment is not running in production mode", () => {
    const warnings = startupWarnings({ ...GOOD, NODE_ENV: "development", REPLIT_DEPLOYMENT: "1" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/NODE_ENV=production/);
  });

  it("stays quiet in local development, where secrets may be unset", () => {
    expect(startupWarnings({ NODE_ENV: "development" })).toEqual([]);
    expect(startupWarnings({})).toEqual([]);
  });
});
