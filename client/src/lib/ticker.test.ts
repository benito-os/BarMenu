import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { startTicker } from "./ticker";

/** Stands in for `document`: only what the ticker reads. */
class FakePage extends EventTarget {
  hidden = false;

  setHidden(hidden: boolean) {
    this.hidden = hidden;
    this.dispatchEvent(new Event("visibilitychange"));
  }
}

describe("startTicker", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("ticks once per interval", () => {
    const onTick = vi.fn();
    startTicker(onTick, 30_000, new FakePage());
    expect(onTick).not.toHaveBeenCalled();
    vi.advanceTimersByTime(90_000);
    expect(onTick).toHaveBeenCalledTimes(3);
  });

  it("pauses while hidden and ticks as soon as the page is visible again", () => {
    const onTick = vi.fn();
    const page = new FakePage();
    startTicker(onTick, 30_000, page);
    page.setHidden(true);
    vi.advanceTimersByTime(600_000);
    expect(onTick).not.toHaveBeenCalled();
    page.setHidden(false);
    expect(onTick).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    expect(onTick).toHaveBeenCalledTimes(2);
  });

  it("starts paused on a hidden page", () => {
    const onTick = vi.fn();
    const page = new FakePage();
    page.hidden = true;
    startTicker(onTick, 30_000, page);
    vi.advanceTimersByTime(90_000);
    expect(onTick).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("never runs two intervals", () => {
    const page = new FakePage();
    startTicker(vi.fn(), 30_000, page);
    page.setHidden(false);
    page.setHidden(false);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("removes the interval and the listener on stop", () => {
    const onTick = vi.fn();
    const page = new FakePage();
    const stop = startTicker(onTick, 30_000, page);
    stop();
    page.setHidden(false);
    vi.advanceTimersByTime(90_000);
    expect(onTick).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });
});
