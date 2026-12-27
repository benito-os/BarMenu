export type AnalyticsFilter = "all" | "never-made" | "least-ordered";

/**
 * The rows the analytics chart and table show, in display order. Always a new
 * array: the input is the TanStack Query cache and must not be sorted in place.
 */
export function analyticsView<T extends { orderCount: number; isNeverMade: boolean }>(
  analytics: readonly T[] | undefined,
  filter: AnalyticsFilter,
): T[] {
  if (!analytics) return [];
  if (filter === "least-ordered") {
    const ascending = [...analytics].sort((a, b) => a.orderCount - b.orderCount);
    return ascending.slice(0, Math.ceil(ascending.length * 0.25));
  }
  const rows = filter === "never-made" ? analytics.filter((drink) => drink.isNeverMade) : [...analytics];
  return rows.sort((a, b) => b.orderCount - a.orderCount);
}
