import { useEffect, useLayoutEffect, useState, type RefObject } from "react";

const FIT_MEDIA_QUERY = "(min-width: 75rem) and (min-height: 40rem)";

function matchesFitViewport(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function")
    return false;
  return window.matchMedia(FIT_MEDIA_QUERY).matches;
}

/** True when the viewport is large enough for the fixed single-screen Today layout. */
export function useFitMode(): boolean {
  const [fit, setFit] = useState(matchesFitViewport);
  useEffect(() => {
    if (
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    )
      return;
    const media = window.matchMedia(FIT_MEDIA_QUERY);
    const update = () => {
      setFit(media.matches);
    };
    update();
    media.addEventListener("change", update);
    return () => {
      media.removeEventListener("change", update);
    };
  }, []);
  return fit;
}

function shallowEqualCounts(
  a: Record<string, number>,
  b: Record<string, number>,
): boolean {
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((key) => a[key] === b[key]);
}

function subscribeFonts(callback: () => void): () => void {
  if (typeof document === "undefined" || !("fonts" in document))
    return () => undefined;
  const fonts = document.fonts;
  let active = true;
  void fonts.ready.then(() => {
    if (active) callback();
  });
  fonts.addEventListener("loadingdone", callback);
  return () => {
    active = false;
    fonts.removeEventListener("loadingdone", callback);
  };
}

/**
 * Hides `[data-fit-row]` elements that do not fit whole inside `containerRef` when
 * `enabled` is true and real layout exists. For grouped lists (`[data-fit-group]`),
 * hides any group whose rows do not fit so a heading never appears without a row,
 * and returns the visible row count per group key.
 */
export function useFitRows(
  containerRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  depsKey: string,
): Record<string, number> {
  const [shownCounts, setShownCounts] = useState<Record<string, number>>({});

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const groups = Array.from(
        container.querySelectorAll<HTMLElement>("[data-fit-group]"),
      );
      const allRows = Array.from(
        container.querySelectorAll<HTMLElement>("[data-fit-row]"),
      );

      if (!enabled || container.clientHeight === 0) {
        for (const group of groups) group.hidden = false;
        for (const row of allRows) row.hidden = false;
        setShownCounts((prev) => (Object.keys(prev).length === 0 ? prev : {}));
        return;
      }

      for (const group of groups) group.hidden = false;
      for (const row of allRows) row.hidden = false;

      const containerBottom = container.getBoundingClientRect().bottom;
      const tolerance = 1;

      if (groups.length > 0) {
        const nextCounts: Record<string, number> = {};
        let truncated = false;
        for (const group of groups) {
          const groupKey = group.dataset.fitGroup ?? "";
          const rows = Array.from(
            group.querySelectorAll<HTMLElement>("[data-fit-row]"),
          );
          if (truncated) {
            for (const row of rows) row.hidden = true;
            group.hidden = true;
            if (groupKey) nextCounts[groupKey] = 0;
            continue;
          }
          let visibleInGroup = 0;
          for (const row of rows) {
            if (truncated) {
              row.hidden = true;
              continue;
            }
            if (
              row.getBoundingClientRect().bottom <=
              containerBottom + tolerance
            ) {
              visibleInGroup += 1;
            } else {
              row.hidden = true;
              truncated = true;
            }
          }
          if (visibleInGroup === 0) {
            group.hidden = true;
          }
          if (groupKey) nextCounts[groupKey] = visibleInGroup;
        }
        setShownCounts((prev) =>
          shallowEqualCounts(prev, nextCounts) ? prev : nextCounts,
        );
      } else {
        let truncated = false;
        for (const row of allRows) {
          if (truncated) {
            row.hidden = true;
            continue;
          }
          if (
            row.getBoundingClientRect().bottom >
            containerBottom + tolerance
          ) {
            row.hidden = true;
            truncated = true;
          }
        }
      }
    };

    measure();
    const stopFonts = subscribeFonts(measure);
    if (typeof ResizeObserver === "undefined") {
      return stopFonts;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      stopFonts();
      observer.disconnect();
    };
  }, [containerRef, enabled, depsKey]);

  return shownCounts;
}

/** Whether a side panel, or the column itself, holds more than it can show. */
function sideOverflows(side: HTMLElement): boolean {
  if (side.scrollHeight > side.clientHeight + 1) return true;
  return Array.from(
    side.querySelectorAll<HTMLElement>(":scope > .today-panel"),
  ).some((panel) => panel.scrollHeight > panel.clientHeight + 1);
}

/** Record keeps at least this many choices, whatever the height. */
const MIN_RECORD_CHOICES = 2;

/**
 * Fits the side column (Record above To review): hides Record choices two at a time from the
 * end, 6 to 4 to 2, until To review shows whole. Only when that is not enough, for example with
 * a notice above on a very short window, it hides To review rows from the end, so that no link
 * is ever cut or focusable while out of sight. Every pass starts from the full column.
 */
export function useFitSide(
  sideRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  depsKey: string,
): void {
  useLayoutEffect(() => {
    const side = sideRef.current;
    if (!side) return;

    const measure = () => {
      const choices = Array.from(
        side.querySelectorAll<HTMLElement>(".record-grid__item"),
      );
      const reviews = Array.from(
        side.querySelectorAll<HTMLElement>("[data-fit-review]"),
      );
      for (const item of [...choices, ...reviews]) item.hidden = false;
      if (!enabled || side.clientHeight === 0) return;

      let shown = choices.length;
      while (shown > MIN_RECORD_CHOICES && sideOverflows(side)) {
        const next = Math.max(MIN_RECORD_CHOICES, shown - 2);
        for (const choice of choices.slice(next, shown)) choice.hidden = true;
        shown = next;
      }
      for (const review of reviews.reverse()) {
        if (!sideOverflows(side)) break;
        review.hidden = true;
      }
    };

    measure();
    const stopFonts = subscribeFonts(measure);
    if (typeof ResizeObserver === "undefined") {
      return stopFonts;
    }
    const observer = new ResizeObserver(measure);
    observer.observe(side);
    return () => {
      stopFonts();
      observer.disconnect();
    };
  }, [sideRef, enabled, depsKey]);
}
