// Cookie utility for tracking guest orders
const ORDER_COOKIE_NAME = "barflores_orders";
const COOKIE_MAX_AGE = 60 * 60 * 24 * 7; // 7 days in seconds

export interface TrackedOrder {
  orderId: string;
  drinkName: string;
  guestName?: string;
  timestamp: number;
  /** Absent in cookies written before this field existed. */
  drinkId?: string;
}

// Browsers drop a cookie write over ~4096 bytes (name + value + attributes).
// The attributes and name take about 90 bytes, so 3500 bytes of encoded value
// leaves a wide margin.
export const MAX_ORDER_COOKIE_VALUE_BYTES = 3500;
export const MAX_TRACKED_ORDERS = 10;

const asString = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);

// encodeURIComponent throws on lone surrogates; replace them first.
// A loop, not a regex: the regex needs a lookbehind, and a lookbehind in a
// regex literal is a syntax error on Safari before 16.4, which would stop
// the whole guest page from loading on older iPhones.
function wellFormed(s: string): string {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    const isHigh = code >= 0xd800 && code <= 0xdbff;
    const isLow = code >= 0xdc00 && code <= 0xdfff;
    if (isHigh) {
      const next = s.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        out += s[i] + s[i + 1];
        i++;
      } else {
        out += "\uFFFD";
      }
    } else if (isLow) {
      out += "\uFFFD"; // a low surrogate with no high one before it
    } else {
      out += s[i];
    }
  }
  return out;
}

/**
 * Parse the raw `document.cookie` string into tracked orders. Never throws:
 * a missing cookie, malformed JSON, non-array JSON or junk entries all yield
 * only the valid entries (possibly none). Newest order first, as stored.
 */
export function parseTrackedOrders(cookieString: string): TrackedOrder[] {
  if (typeof cookieString !== "string") return [];
  const prefix = ORDER_COOKIE_NAME + "=";
  const part = cookieString
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(prefix));
  if (!part) return [];

  let parsed: unknown;
  try {
    // Everything after the first "=" is the value (it may contain "=").
    parsed = JSON.parse(decodeURIComponent(part.slice(prefix.length)));
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];

  const orders: TrackedOrder[] = [];
  for (const entry of parsed) {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) continue;
    const e = entry as Record<string, unknown>;
    const orderId = asString(e.orderId);
    if (!orderId) continue;
    const guestName = asString(e.guestName);
    const order: TrackedOrder = {
      orderId,
      // Empty falls through to the banner's "Your Drink" fallback.
      drinkName: asString(e.drinkName) ?? "",
      timestamp: typeof e.timestamp === "number" && Number.isFinite(e.timestamp) ? e.timestamp : 0,
    };
    if (guestName !== undefined) order.guestName = guestName;
    const drinkId = asString(e.drinkId);
    if (drinkId) order.drinkId = drinkId;
    orders.push(order);
  }
  return orders;
}

const encodeOrders = (orders: TrackedOrder[]): string =>
  encodeURIComponent(
    JSON.stringify(
      orders.map((o) => ({
        ...o,
        drinkName: wellFormed(o.drinkName),
        ...(o.guestName !== undefined ? { guestName: wellFormed(o.guestName) } : {}),
      })),
    ),
  );

const truncateChars = (s: string | undefined, max: number): string | undefined =>
  s === undefined ? s : Array.from(s).slice(0, max).join("");

/**
 * Build the encoded cookie value. Keeps at most MAX_TRACKED_ORDERS entries and
 * keeps the encoded value within the byte budget by dropping the OLDEST
 * entries (the end of the array) first. The newest order (index 0) is always
 * kept: if it alone is over budget its free-text fields are truncated.
 */
export function serializeTrackedOrders(
  orders: TrackedOrder[],
  maxBytes: number = MAX_ORDER_COOKIE_VALUE_BYTES,
): string {
  let kept = orders.slice(0, MAX_TRACKED_ORDERS);
  let encoded = encodeOrders(kept);
  while (encoded.length > maxBytes && kept.length > 1) {
    kept = kept.slice(0, -1);
    encoded = encodeOrders(kept);
  }
  if (encoded.length > maxBytes && kept.length === 1) {
    const only = kept[0];
    for (let max = 40; max >= 0; max = max > 0 ? Math.floor(max / 2) : -1) {
      const shrunk: TrackedOrder = { ...only, drinkName: truncateChars(only.drinkName, max) ?? "" };
      if (only.guestName !== undefined) shrunk.guestName = truncateChars(only.guestName, max);
      encoded = encodeOrders([shrunk]);
      if (encoded.length <= maxBytes) break;
    }
  }
  return encoded;
}

/**
 * Get all tracked orders from cookies
 */
export function getTrackedOrders(): TrackedOrder[] {
  if (typeof document === "undefined") return [];
  return parseTrackedOrders(document.cookie);
}

/**
 * Add a new order to tracked orders in cookies
 */
export function addTrackedOrder(order: TrackedOrder): void {
  if (typeof document === "undefined") return;
  
  const existingOrders = getTrackedOrders();
  
  // Add new order to the beginning of the array
  const updatedOrders = [order, ...existingOrders];
  
  // Count and byte-size trimming happen in serializeTrackedOrders.
  saveTrackedOrders(updatedOrders);
}

/**
 * Remove an order from tracked orders (when it's completed/cancelled)
 */
export function removeTrackedOrder(orderId: string): void {
  if (typeof document === "undefined") return;
  
  const existingOrders = getTrackedOrders();
  const updatedOrders = existingOrders.filter((o) => o.orderId !== orderId);
  
  saveTrackedOrders(updatedOrders);
}

/**
 * Clear all tracked orders
 */
export function clearTrackedOrders(): void {
  if (typeof document === "undefined") return;
  
  document.cookie = `${ORDER_COOKIE_NAME}=; path=/; max-age=0`;
}

/**
 * Save tracked orders to cookies
 */
function saveTrackedOrders(orders: TrackedOrder[]): void {
  if (typeof document === "undefined") return;
  
  const encoded = serializeTrackedOrders(orders);
  document.cookie = `${ORDER_COOKIE_NAME}=${encoded}; path=/; max-age=${COOKIE_MAX_AGE}; samesite=lax`;
  
  // Dispatch custom event to notify components that orders have changed
  window.dispatchEvent(new CustomEvent('ordersUpdated'));
}

/**
 * Get order IDs only (for easier API queries)
 */
export function getTrackedOrderIds(): string[] {
  return getTrackedOrders().map((o) => o.orderId);
}
