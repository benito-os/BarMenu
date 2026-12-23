import type { OrderWithDrink } from "@shared/validation";

/** Ids of orders awaiting bartender action (excludes served and anything else). */
export function pendingOrderIds(
  orders: ReadonlyArray<Pick<OrderWithDrink, "id" | "status">>,
): string[] {
  return orders
    .filter((o) => o.status === "requested" || o.status === "in_progress")
    .map((o) => o.id);
}

/**
 * Ids in `current` that were not in `seen`. `seen === null` means the first
 * successful load: nothing is new, so the page never chimes for orders that
 * were already there when it opened.
 */
export function newOrderIds(
  seen: ReadonlySet<string> | null,
  current: readonly string[],
): string[] {
  if (seen === null) return [];
  return current.filter((id) => !seen.has(id));
}

/** Tab title with the pending-count badge. */
export function queueTabTitle(pendingCount: number, originalTitle: string): string {
  return pendingCount > 0 ? `(${pendingCount}) ${originalTitle}` : originalTitle;
}
