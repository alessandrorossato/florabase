const SETTLE_MS = 2500;

/**
 * Brings a section into view and keeps it there while the panels above it are still loading,
 * until the page settles or the reader takes over. Returns a function that stops it.
 */
export function scrollToAnchor(id: string): () => void {
  const scroll = () => {
    document.getElementById(id)?.scrollIntoView({ block: "start" });
  };
  const frame = requestAnimationFrame(scroll);
  const observer =
    typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scroll);
  const main = document.querySelector(".identity-detail-main");
  if (main) observer?.observe(main);
  const takeOver = ["wheel", "touchstart", "pointerdown", "keydown"] as const;
  const stop = () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
    observer?.disconnect();
    for (const type of takeOver) window.removeEventListener(type, stop);
  };
  const timer = setTimeout(stop, SETTLE_MS);
  for (const type of takeOver)
    window.addEventListener(type, stop, { passive: true });
  return stop;
}
