// The guest menu's freshness rules, exercised on a real QueryClient (no DOM
// needed: TanStack Query's core and its focus manager run in node).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver, focusManager } from "@tanstack/react-query";
import { HttpError } from "./queryClient";
import {
  GUEST_MENU_STALE_MS,
  guestMenuQueryOptions,
  shouldRefetchMenuAfterOrderError,
} from "./guestMenu";

describe("guestMenuQueryOptions", () => {
  it("asks for the combined endpoint and waits for a slug", () => {
    // The default query function joins the key with "/", so this key is the URL.
    expect(guestMenuQueryOptions("late-harvest").queryKey.join("/")).toBe("/api/menus/late-harvest/full");
    expect(guestMenuQueryOptions("late-harvest").enabled).toBe(true);
    expect(guestMenuQueryOptions(undefined).enabled).toBe(false);
    expect(guestMenuQueryOptions("").enabled).toBe(false);
  });
});

describe("guest menu refresh after a drink is 86'd", () => {
  let client: QueryClient;
  let outOfStock: boolean;
  let fetches: number;
  let stop: () => void;
  let observer: QueryObserver<{ drinks: { name: string; isOutOfStock: boolean }[] }>;

  beforeEach(async () => {
    vi.useFakeTimers();
    focusManager.setFocused(true);
    outOfStock = false;
    fetches = 0;
    // Same defaults as the app's client: never stale, never refetch.
    client = new QueryClient({
      defaultOptions: { queries: { staleTime: Infinity, refetchOnWindowFocus: false, retry: false } },
    });
    // mount() is what QueryClientProvider does: it connects the client to the
    // focus manager, so a focus event reaches the queries.
    client.mount();
    observer = new QueryObserver(client, {
      ...guestMenuQueryOptions("late-harvest"),
      queryFn: async () => {
        fetches += 1;
        return { drinks: [{ name: "Orchard Manhattan", isOutOfStock: outOfStock }] };
      },
    });
    stop = observer.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
  });

  afterEach(() => {
    stop();
    client.unmount();
    client.clear();
    focusManager.setFocused(undefined);
    vi.useRealTimers();
  });

  const refocus = async () => {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await vi.advanceTimersByTimeAsync(0);
  };
  const shownOutOfStock = () => observer.getCurrentResult().data?.drinks[0].isOutOfStock;

  it("loads once", () => {
    expect(fetches).toBe(1);
    expect(shownOutOfStock()).toBe(false);
  });

  it("does not refetch on focus while the menu is still fresh", async () => {
    outOfStock = true;
    await vi.advanceTimersByTimeAsync(GUEST_MENU_STALE_MS - 1);
    await refocus();
    expect(fetches).toBe(1);
    expect(shownOutOfStock()).toBe(false);
  });

  it("refetches on focus once stale, and shows the drink as out of stock", async () => {
    outOfStock = true;
    await vi.advanceTimersByTimeAsync(GUEST_MENU_STALE_MS + 1);
    expect(fetches).toBe(1); // going stale alone does not poll
    await refocus();
    expect(fetches).toBe(2);
    expect(shownOutOfStock()).toBe(true);
  });

  it("shows the drink again after it is restocked", async () => {
    outOfStock = true;
    await vi.advanceTimersByTimeAsync(GUEST_MENU_STALE_MS + 1);
    await refocus();
    outOfStock = false;
    await vi.advanceTimersByTimeAsync(GUEST_MENU_STALE_MS + 1);
    await refocus();
    expect(fetches).toBe(3);
    expect(shownOutOfStock()).toBe(false);
  });

  it("a query left on the app defaults would never notice", async () => {
    const plain = new QueryObserver(client, {
      queryKey: ["plain"],
      queryFn: async () => ({ stale: outOfStock }),
    });
    const stopPlain = plain.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    outOfStock = true;
    await vi.advanceTimersByTimeAsync(GUEST_MENU_STALE_MS * 10);
    await refocus();
    expect(plain.getCurrentResult().data).toEqual({ stale: false });
    stopPlain();
  });
});

describe("shouldRefetchMenuAfterOrderError", () => {
  it("reloads the menu when the server rejects the order", () => {
    expect(shouldRefetchMenuAfterOrderError(new HttpError(400, "Drink is out of stock"))).toBe(true);
  });

  it("does not reload for rate limiting, server errors or a dropped connection", () => {
    expect(shouldRefetchMenuAfterOrderError(new HttpError(429, "Too many orders"))).toBe(false);
    expect(shouldRefetchMenuAfterOrderError(new HttpError(500, "boom"))).toBe(false);
    expect(shouldRefetchMenuAfterOrderError(new TypeError("Failed to fetch"))).toBe(false);
    expect(shouldRefetchMenuAfterOrderError(undefined)).toBe(false);
  });
});
