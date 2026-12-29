/**
 * Decisions about orders that storage acts on, kept here so they can be
 * tested without a database.
 */
import { sql, type SQL } from "drizzle-orm";
import { StorageError } from "./errors";

/**
 * The sentence to refuse with when an order asks for a mocktail version the
 * drink does not have, or undefined when the request is fine. A drink that is
 * a mocktail already has nothing to refuse.
 *
 * `alreadyMocktail` is for edits: the dashboard sends asMocktail back with
 * every save, so an order that already has it (the drink's option was switched
 * off since) keeps it and its name and notes stay editable.
 */
export function mocktailProblem(
  drink: { isMocktail: boolean; canBeMocktail: boolean },
  asMocktail: boolean | null | undefined,
  alreadyMocktail = false,
): string | undefined {
  if (!asMocktail || alreadyMocktail) return undefined;
  if (drink.canBeMocktail || drink.isMocktail) return undefined;
  return "This drink has no mocktail version. Untick the mocktail option and try again.";
}

export function mocktailRefusal(problem: string, context?: Record<string, unknown>): StorageError {
  return new StorageError(problem, { status: 400, code: "MOCKTAIL_NOT_OFFERED", context });
}

/**
 * What to set besides the status when an order moves to `status`. completedAt
 * uses the database clock, like requestedAt's column default, so a wait time
 * cannot be skewed by the app server's clock.
 */
export function completionFields(status: string): { completedAt?: SQL } {
  return status === "served" || status === "cancelled" ? { completedAt: sql`now()` } : {};
}

/**
 * What clearing a served order writes: the time it was cleared, from the
 * database clock, and nothing else. The order's status and times stay.
 */
export function clearedFields(): { clearedAt: SQL } {
  return { clearedAt: sql`now()` };
}
