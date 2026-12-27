import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { getTrackedOrderIds, getTrackedOrders, removeTrackedOrder } from "@/lib/orderCookies";
import { activeDrinkIds, trackedOrderRows, type OrderSnapshot, type ServerOrder } from "@/lib/trackedOrders";

// One batch request for every tracked order. The ids are read when the request
// goes out and are not part of the query key: a new or removed order must not
// start a new, empty query.
async function fetchTrackedOrders(): Promise<OrderSnapshot> {
  const requestedIds = getTrackedOrderIds();
  if (requestedIds.length === 0) return { requestedIds, orders: [] };

  const response = await fetch(`/api/orders/by-ids?ids=${encodeURIComponent(requestedIds.join(","))}`);
  // Keep every order tracked and the last good answer on screen.
  if (!response.ok) {
    console.warn(`Batch order fetch returned ${response.status}, will retry`);
    throw new Error(`Batch order fetch returned ${response.status}`);
  }
  const orders: ServerOrder[] = await response.json();

  // Orders that were tracked but no longer exist server-side are 404-equivalent:
  // remove from cookies so we stop asking for them.
  const returnedIds = new Set(orders.map((o) => o.id));
  for (const id of requestedIds) {
    if (!returnedIds.has(id)) removeTrackedOrder(id);
  }

  return { requestedIds, orders };
}

/**
 * The guest's tracked orders and their status, polled every 5 s. Call it once
 * per page: each caller would run its own poll timer.
 */
export function useTrackedOrders() {
  const [tracked, setTracked] = useState(getTrackedOrders);
  // What the cookie held when the page loaded; anything else was placed since.
  const [loadedIds] = useState(() => new Set(tracked.map((o) => o.orderId)));

  useEffect(() => {
    const reload = () => setTracked(getTrackedOrders());
    reload();
    window.addEventListener("ordersUpdated", reload);
    return () => window.removeEventListener("ordersUpdated", reload);
  }, []);

  const { data, dataUpdatedAt, errorUpdatedAt, refetch } = useQuery<OrderSnapshot>({
    queryKey: ["/api/orders/by-ids"],
    queryFn: fetchTrackedOrders,
    enabled: tracked.length > 0,
    refetchInterval: 5000,
    staleTime: 0,
  });

  // Ask about a new order right away instead of at the next poll.
  const seenIds = useRef(loadedIds);
  useEffect(() => {
    const added = tracked.some((o) => !seenIds.current.has(o.orderId));
    seenIds.current = new Set(tracked.map((o) => o.orderId));
    if (added) refetch({ cancelRefetch: false });
  }, [tracked, refetch]);

  // Stop tracking orders once they are served or cancelled.
  useEffect(() => {
    for (const order of data?.orders ?? []) {
      if (order.status === "served" || order.status === "cancelled") removeTrackedOrder(order.id);
    }
  }, [data]);

  // Not `isError`: with no data yet, TanStack clears it while each retry is in
  // flight, which would make the failure row blink on every poll.
  const requestFailed = errorUpdatedAt > dataUpdatedAt;

  return {
    rows: trackedOrderRows(tracked, data, { requestFailed, loadedIds }),
    orderedDrinkIds: activeDrinkIds(tracked, data),
  };
}
