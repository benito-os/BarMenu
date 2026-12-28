export type WaitLevel = "normal" | "warning" | "urgent";

/** Whole minutes an order has waited. Never negative, even with clock skew. */
export function waitMinutes(requestedAt: string | Date, now: number): number {
  return Math.max(0, Math.floor((now - new Date(requestedAt).getTime()) / 60000));
}

/** Badge text for a wait in whole minutes. */
export function waitLabel(minutes: number): string {
  if (minutes < 1) return "<1m";
  if (minutes >= 60) return `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  return `${minutes}m`;
}

export function waitLevel(
  minutes: number,
  { warning, urgent }: { warning: number; urgent: number },
): WaitLevel {
  if (minutes >= urgent) return "urgent";
  if (minutes >= warning) return "warning";
  return "normal";
}
