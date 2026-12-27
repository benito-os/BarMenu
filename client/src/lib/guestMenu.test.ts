// The guest menu's freshness rules, exercised on a real QueryClient (no DOM
// needed: TanStack Query's core and its focus manager run in node).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryObserver, focusManager } from "@tanstack/react-query";
import { HttpError } from "./queryClient";
import {
  GUEST_MENU_STALE_MS,
  buildOrderPayload,
  guestMenuQueryOptions,
  menuViewState,
  orderedSections,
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

  it("encodes the slug so the key still joins into a valid URL", () => {
    expect(guestMenuQueryOptions("50% off").queryKey.join("/")).toBe("/api/menus/50%25%20off/full");
    expect(guestMenuQueryOptions("café").queryKey.join("/")).toBe("/api/menus/caf%C3%A9/full");
    expect(guestMenuQueryOptions("a b").queryKey[0]).toBe("/api/menus");
  });
});

describe("orderedSections", () => {
  it("keeps the owner's order, then adds the rest alphabetically", () => {
    expect(orderedSections(["Stirred", "Shaken"], ["Zero", "Shaken", "Hot", "Stirred"])).toEqual([
      "Stirred",
      "Shaken",
      "Hot",
      "Zero",
    ]);
  });

  it("lists a section entered twice only once, at its first position", () => {
    expect(orderedSections(["Sours", "Tiki", "Sours"], ["Tiki", "Sours"])).toEqual(["Sours", "Tiki"]);
  });

  it("drops empty sections and sorts when the menu has no order", () => {
    expect(orderedSections(["Empty", "Sours"], ["Sours"])).toEqual(["Sours"]);
    expect(orderedSections(undefined, ["b", "a"])).toEqual(["a", "b"]);
    expect(orderedSections([], ["b", "a"])).toEqual(["a", "b"]);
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

describe("menuViewState", () => {
  const base = { isLoading: false, isError: false, isNotFound: false, hasData: false };

  it("shows the skeleton while the first load is in flight", () => {
    expect(menuViewState({ ...base, isLoading: true })).toBe("loading");
  });

  it("shows the menu once data is there", () => {
    expect(menuViewState({ ...base, hasData: true })).toBe("menu");
  });

  it("offers a retry when the first load fails", () => {
    expect(menuViewState({ ...base, isError: true })).toBe("failed");
  });

  it("keeps the last good menu when a background refetch fails", () => {
    expect(menuViewState({ ...base, isError: true, hasData: true })).toBe("menu");
  });

  it("says the menu is missing on a 404 with no data", () => {
    expect(menuViewState({ ...base, isError: true, isNotFound: true })).toBe("missing");
  });

  it("says the menu is missing when a refetch 404s over stale data (deleted while open)", () => {
    expect(menuViewState({ ...base, isError: true, isNotFound: true, hasData: true })).toBe("missing");
  });

  it("falls back to missing when there is no data, no error and nothing loading", () => {
    expect(menuViewState(base)).toBe("missing");
  });
});

describe("buildOrderPayload", () => {
  it("keeps asMocktail for a mocktail-capable drink and sends the other fields as given", () => {
    expect(
      buildOrderPayload({ id: "d1", canBeMocktail: true }, { guestName: "Alex", comments: "Extra ice", asMocktail: true }, "m1"),
    ).toEqual({ drinkId: "d1", menuId: "m1", guestName: "Alex", comments: "Extra ice", asMocktail: true });
  });

  it("forces asMocktail false for a drink that cannot be a mocktail, even with a stale true flag", () => {
    expect(buildOrderPayload({ id: "d2", canBeMocktail: false }, { asMocktail: true }, "m1").asMocktail).toBe(false);
    expect(buildOrderPayload({ id: "d2" }, { asMocktail: true }, "m1").asMocktail).toBe(false);
    expect(buildOrderPayload({ id: "d2", canBeMocktail: null }, { asMocktail: true }, "m1").asMocktail).toBe(false);
  });

  it("omits blank name and comments and defaults asMocktail to false", () => {
    const payload = buildOrderPayload({ id: "d3", canBeMocktail: true }, { guestName: "", comments: "" }, undefined);
    expect(payload).toEqual({ drinkId: "d3", menuId: undefined, guestName: undefined, comments: undefined, asMocktail: false });
  });
});
