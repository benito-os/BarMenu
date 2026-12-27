/**
 * Query-key prefixes (the first element of a TanStack Query key) that go stale
 * after a successful CSV import of the given entity type.
 *
 * Several keys carry a second element (a menu id), so callers should match on
 * `queryKey[0]` with a predicate instead of an exact key.
 */
import { availabilityQueryPrefixes, isAvailabilityQuery } from "./availability";

export type ImportEntity = "menus" | "drinks" | "ingredients" | "orders";

export function queryKeyPrefixesForImport(entity: ImportEntity): string[] {
  switch (entity) {
    case "menus":
      return ["/api/menus"];
    case "drinks":
      return ["/api/drinks/all", "/api/analytics"];
    case "ingredients":
      // Drink availability depends on ingredient stock.
      return ["/api/ingredients", ...availabilityQueryPrefixes()];
    case "orders":
      return ["/api/orders/queue", "/api/analytics"];
  }
}

export function isStaleAfterImport(entity: ImportEntity, queryKey: readonly unknown[]): boolean {
  if (queryKeyPrefixesForImport(entity).includes(String(queryKey[0]))) return true;
  return entity === "ingredients" && isAvailabilityQuery(queryKey);
}
