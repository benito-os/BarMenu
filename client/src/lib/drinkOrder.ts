/** Positions of drinks within a menu (`sortOrder`). */
export interface DrinkPosition {
  id: string;
  sortOrder: number;
}

/**
 * The new positions after dragging `activeId` onto `overId`. `section` is the
 * section's drinks in the order shown. They keep the positions the section
 * already uses (made distinct where two are equal), so no other section's
 * drinks have to change. Empty when nothing moves.
 */
export function reorderSection(
  section: ReadonlyArray<DrinkPosition>,
  activeId: string,
  overId: string,
): DrinkPosition[] {
  const from = section.findIndex((d) => d.id === activeId);
  const to = section.findIndex((d) => d.id === overId);
  if (from === -1 || to === -1 || from === to) return [];

  const ids = section.map((d) => d.id);
  ids.splice(to, 0, ...ids.splice(from, 1));

  let previous = -1;
  const slots = section
    .map((d) => d.sortOrder)
    .sort((a, b) => a - b)
    .map((value) => (previous = Math.max(value, previous + 1)));

  return ids.map((id, index) => ({ id, sortOrder: slots[index] }));
}

/**
 * A cached drinks list with the new positions written in. Returns the same
 * array when none of its drinks change.
 */
export function applyDrinkOrder<T extends DrinkPosition>(
  drinks: T[],
  updates: ReadonlyArray<DrinkPosition>,
): T[] {
  const positions = new Map(updates.map((u) => [u.id, u.sortOrder]));
  let changed = false;
  const next = drinks.map((drink) => {
    const sortOrder = positions.get(drink.id);
    if (sortOrder === undefined || sortOrder === drink.sortOrder) return drink;
    changed = true;
    return { ...drink, sortOrder };
  });
  return changed ? next : drinks;
}

/**
 * The position for a new drink: after the highest one in the menu. 1 for an
 * empty menu, and for a menu whose drinks have not been loaded.
 */
export function nextSortOrder(
  menuDrinks: ReadonlyArray<{ sortOrder?: number | null }> | undefined,
): number {
  return (menuDrinks ?? []).reduce((max, d) => Math.max(max, d.sortOrder ?? 0), 0) + 1;
}
