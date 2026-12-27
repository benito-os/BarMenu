import type { TrackedOrder } from "./orderCookies";

/** An order row as `GET /api/orders/by-ids` returns it (the fields used here). */
export interface ServerOrder {
  id: string;
  drinkId: string;
  guestName: string | null;
  comments: string | null;
  asMocktail: boolean;
  status: "requested" | "in_progress" | "served" | "cancelled";
}

/**
 * One successful status response, with the ids it was asked about. The second
 * part tells "the server no longer has this order" apart from "this order was
 * placed after the request went out".
 */
export interface OrderSnapshot {
  requestedIds: string[];
  orders: ServerOrder[];
}

export type TrackedOrderRow = {
  id: string;
  drinkName: string;
} & (
  | {
      kind: "active";
      status: ServerOrder["status"];
      guestName?: string | null;
      comments?: string | null;
      asMocktail?: boolean;
    }
  | { kind: "unavailable" }
);

const isActive = (status: ServerOrder["status"]) => status !== "served" && status !== "cancelled";

/**
 * Drinks with an order that is still open, for the menu's "Ordered" buttons.
 * An order nobody has asked the server about yet counts, using the drink id
 * from the cookie (old cookies have none, so they wait for the first answer).
 */
export function activeDrinkIds(tracked: TrackedOrder[], snapshot: OrderSnapshot | undefined): Set<string> {
  const ids = new Set<string>();
  for (const entry of tracked) {
    const order = snapshot?.orders.find((o) => o.id === entry.orderId);
    if (order) {
      if (isActive(order.status)) ids.add(order.drinkId);
    } else if (entry.drinkId && !snapshot?.requestedIds.includes(entry.orderId)) {
      ids.add(entry.drinkId);
    }
  }
  return ids;
}

/**
 * The banner's rows, from the tracked orders and the last good response.
 *
 * - answered: the last known status, even if a later request failed; served
 *   and cancelled orders have no row
 * - asked about but not returned: the order is gone, no row
 * - not answered yet, placed since the page loaded: "requested"
 * - not answered yet, loaded from the cookie: "unavailable" once a request
 *   has failed, and no row while the first one is still on its way
 *
 * `tracked` is newest first; rows come out oldest first, like the server's.
 */
export function trackedOrderRows(
  tracked: TrackedOrder[],
  snapshot: OrderSnapshot | undefined,
  { requestFailed, loadedIds }: { requestFailed: boolean; loadedIds: ReadonlySet<string> },
): TrackedOrderRow[] {
  const active: TrackedOrderRow[] = [];
  const unavailable: TrackedOrderRow[] = [];
  for (const entry of [...tracked].reverse()) {
    const id = entry.orderId;
    const drinkName = entry.drinkName;
    const order = snapshot?.orders.find((o) => o.id === id);
    if (order) {
      if (!isActive(order.status)) continue;
      const { status, guestName, comments, asMocktail } = order;
      active.push({ id, drinkName, kind: "active", status, guestName, comments, asMocktail });
    } else if (snapshot?.requestedIds.includes(id)) {
      continue;
    } else if (!loadedIds.has(id)) {
      active.push({ id, drinkName, kind: "active", status: "requested", guestName: entry.guestName });
    } else if (requestFailed) {
      unavailable.push({ id, drinkName, kind: "unavailable" });
    }
  }
  return [...active, ...unavailable];
}
