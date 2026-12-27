/**
 * Warnings to log once at start-up when the configuration will run but is
 * weaker than it looks. Pure: takes the environment, returns sentences, and
 * never includes a secret's value. Warnings only: a deployment that starts
 * today must keep starting.
 */
type Env = Record<string, string | undefined>;

export const MIN_PASSWORD_LENGTH = 12;
export const MIN_SESSION_SECRET_LENGTH = 32;

export function startupWarnings(env: Env): string[] {
  const warnings: string[] = [];

  const password = env.DASHBOARD_PASSWORD;
  if (password && password.length < MIN_PASSWORD_LENGTH) {
    warnings.push(
      `DASHBOARD_PASSWORD is shorter than ${MIN_PASSWORD_LENGTH} characters. It is the only thing protecting the dashboard: set a longer one in Secrets and republish.`,
    );
  }

  const secret = env.SESSION_SECRET;
  if (secret && secret.length < MIN_SESSION_SECRET_LENGTH) {
    warnings.push(
      `SESSION_SECRET is shorter than ${MIN_SESSION_SECRET_LENGTH} characters. Generate one with "openssl rand -base64 48", set it in Secrets and republish (everyone is signed out once).`,
    );
  }

  // Outside production mode the session cookie is not marked secure and the
  // missing-secret checks do not run.
  if (env.REPLIT_DEPLOYMENT === "1" && env.NODE_ENV !== "production") {
    warnings.push(
      "This is a published deployment but NODE_ENV is not production, so the login cookie is not marked secure. Start it with NODE_ENV=production (npm run start does).",
    );
  }

  return warnings;
}
