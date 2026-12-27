/**
 * The value of the order rate-limit box, or null when it must not be saved.
 * Empty is null, never 0: 0 turns the limit off.
 */
export function parseRateLimitInput(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const value = Number(text);
  return value <= 1000 ? value : null;
}
