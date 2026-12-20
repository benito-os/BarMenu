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
    queryKey: ["/api/menus", slug, "full"] as const,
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
