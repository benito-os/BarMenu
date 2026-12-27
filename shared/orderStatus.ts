/**
 * The order workflow, in one place: requested -> in_progress -> served, with
 * cancel allowed until an order is served. Served and cancelled are final.
 *
 * Used by the single-order route and by the batch update, so the two cannot
 * drift apart.
 */
export const ORDER_STATUSES = ["requested", "in_progress", "served", "cancelled"] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  requested: ["in_progress", "cancelled"],
  in_progress: ["served", "cancelled"],
  served: [],
  cancelled: [],
};

/** Statuses that are not final: the order is still in the queue. */
export const OPEN_ORDER_STATUSES = ORDER_STATUSES.filter(
  (status) => ORDER_TRANSITIONS[status].length > 0,
);

const isOrderStatus = (value: string): value is OrderStatus =>
  (ORDER_STATUSES as readonly string[]).includes(value);

/** Statuses an order in `from` may move to. Empty for a final or unknown status. */
export function allowedTransitions(from: string): readonly OrderStatus[] {
  return isOrderStatus(from) ? ORDER_TRANSITIONS[from] : [];
}

export function canTransition(from: string, to: string): boolean {
  return (allowedTransitions(from) as readonly string[]).includes(to);
}

/** Statuses an order must currently be in to be moved to `to`. */
export function statusesThatCanBecome(to: string): OrderStatus[] {
  return ORDER_STATUSES.filter((from) => canTransition(from, to));
}
