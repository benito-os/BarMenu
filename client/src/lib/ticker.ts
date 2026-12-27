type VisibilitySource = Pick<Document, "hidden" | "addEventListener" | "removeEventListener">;

/**
 * Calls `onTick` every `intervalMs` while the page is visible, and once as
 * soon as a hidden page becomes visible again. Returns the stop function.
 */
export function startTicker(
  onTick: () => void,
  intervalMs: number,
  page: VisibilitySource,
): () => void {
  let timer: ReturnType<typeof setInterval> | undefined;
  const pause = () => {
    clearInterval(timer);
    timer = undefined;
  };
  const run = () => {
    if (timer === undefined) timer = setInterval(onTick, intervalMs);
  };
  const onVisibilityChange = () => {
    if (page.hidden) {
      pause();
    } else {
      onTick();
      run();
    }
  };

  page.addEventListener("visibilitychange", onVisibilityChange);
  if (!page.hidden) run();

  return () => {
    page.removeEventListener("visibilitychange", onVisibilityChange);
    pause();
  };
}
