import { encodeSlug } from "./menuUrl";
import { HttpError } from "./queryClient";

/**
 * How the guest menu page loads and refreshes `/api/menus/:slug/full`.
 *
 * The app-wide default is "never stale, never refetch". A guest menu has to
 * notice a drink that was 86'd after the page loaded, so this query goes
 * stale after 30 s and refetches when the phone comes back to the page.
 */
export const GUEST_MENU_STALE_MS = 30_000;

export function guestMenuQueryOptions(slug: string | undefined) {
  return {
    // The default query function joins the key with "/" into the URL.
    queryKey: ["/api/menus", slug && encodeSlug(slug), "full"] as const,
    enabled: !!slug,
    staleTime: GUEST_MENU_STALE_MS,
    refetchOnWindowFocus: true,
  };
}

/**
 * A rejected order (400) usually means the drink was 86'd or ran out since
 * the page loaded, so the menu should reload. Rate limiting (429), a dropped
 * connection or a server error say nothing about the menu.
 */
export function shouldRefetchMenuAfterOrderError(error: unknown): boolean {
  return error instanceof HttpError && error.status === 400;
}

export type MenuViewState = "loading" | "failed" | "missing" | "menu";

/**
 * Which block the guest menu page shows.
 *
 * TanStack Query sets `isError` after a failed background REFETCH even though
 * `data` is still the last good response (the menu refetches on window focus,
 * see above). That must not replace a menu the guest is reading, so an error
 * with data present keeps the menu on screen.
 *
 * The one exception is a 404: the menu was deleted while the page was open,
 * so the stale copy is no longer true and "missing" wins over it.
 *
 * - loading: first load in flight, nothing to show yet
 * - failed:  error other than 404 and no data (retryable)
 * - missing: 404, or no data and no error
 * - menu:    data present (including a failed refetch that is not a 404)
 */
export function menuViewState(query: {
  isLoading: boolean;
  isError: boolean;
  isNotFound: boolean;
  hasData: boolean;
}): MenuViewState {
  if (query.isError && query.isNotFound) return "missing";
  if (query.hasData) return "menu";
  if (query.isError) return "failed";
  if (query.isLoading) return "loading";
  return "missing";
}

/**
 * Section headings in page order: the menu's own order first, then any section
 * the menu does not list, alphabetically. Sections without drinks are left out,
 * and a name entered twice appears once.
 */
export function orderedSections(menuSections: string[] | null | undefined, drinkSections: string[]): string[] {
  const listed = (menuSections ?? []).filter((section) => drinkSections.includes(section));
  const rest = drinkSections.filter((section) => !listed.includes(section)).sort();
  return Array.from(new Set([...listed, ...rest]));
}

export interface OrderDraft {
  guestName?: string;
  comments?: string;
  asMocktail?: boolean;
}

/**
 * The body of `POST /api/orders`. Blank name and comments are omitted, and
 * `asMocktail` is only ever true for a drink that can be made as a mocktail,
 * so a stale checkbox value can never reach the server.
 */
export function buildOrderPayload(
  drink: { id: string; canBeMocktail?: boolean | null },
  draft: OrderDraft,
  menuId?: string,
) {
  return {
    drinkId: drink.id,
    menuId,
    guestName: draft.guestName || undefined,
    comments: draft.comments || undefined,
    asMocktail: drink.canBeMocktail === true && draft.asMocktail === true,
  };
}
