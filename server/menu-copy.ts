/**
 * Choosing the slug for a duplicated menu. Pure: no database.
 */
import { isUniqueViolation, StorageError } from "./errors";

const SLUG_MAX = 80; // menuSlugField in shared/validation
const ATTEMPTS = 5;

/** `<slug>-copy`, then `-copy-2`, `-copy-3`, ... shortening `slug` to fit. */
export function copySlugCandidate(slug: string, n: number): string {
  const suffix = n === 1 ? "-copy" : `-copy-${n}`;
  const room = SLUG_MAX - suffix.length;
  if (slug.length <= room) return slug + suffix;
  // Do not end on half a surrogate pair, or on a hyphen or space.
  const base = slug.slice(0, room).replace(/[\uD800-\uDBFF]$/, "").replace(/[-\s]+$/, "");
  return base + suffix;
}

/**
 * Run a whole duplicate transaction, and run it again if another menu took
 * the slug between its lookup and its insert. The next run sees that menu and
 * moves on to the next candidate.
 */
export async function retryOnSlugClash<T>(attempt: () => Promise<T>): Promise<T> {
  for (let tries = 1; ; tries++) {
    try {
      return await attempt();
    } catch (error) {
      if (!isUniqueViolation(error, "menus_slug_unique")) throw error;
      if (tries >= ATTEMPTS) {
        throw new StorageError(
          "Could not find a free slug for the copy. Reload the page and duplicate the menu again.",
          { status: 409, code: "MENU_SLUG_TAKEN" },
        );
      }
    }
  }
}
