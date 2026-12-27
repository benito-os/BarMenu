/**
 * Next on-hand quantity after a +/- step.
 *
 * Clamps at zero, treats a non-finite current value (NaN, undefined, Infinity)
 * as zero, and always returns a whole number. A non-finite delta is ignored.
 */
export function nextOnHand(current: number, delta: number): number {
  const base = Number.isFinite(current) ? Math.trunc(current) : 0;
  const step = Number.isFinite(delta) ? Math.trunc(delta) : 0;
  return Math.max(0, base + step);
}
