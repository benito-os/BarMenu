/**
 * The cached queries whose data says whether a drink can be made
 * (`missingIngredients`, `isMakeable`). The server works these out from
 * ingredient stock, so every ingredient change makes them stale.
 */
export function availabilityQueryPrefixes(): string[] {
  // Manage Drinks and Recipes: ["/api/drinks/all", menuId]
  return ["/api/drinks/all"];
}

export function isAvailabilityQuery(queryKey: readonly unknown[]): boolean {
  if (availabilityQueryPrefixes().includes(String(queryKey[0]))) return true;
  // The guest menu, ["/api/menus", slug, "full"]. The menu list shares the
  // first element but carries no drinks.
  return queryKey[0] === "/api/menus" && queryKey[2] === "full";
}
