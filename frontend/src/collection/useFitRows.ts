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

/**
 * Steps Today's Record choices down from 6 to 4 when the side column height is too tight
 * for 6 choices plus To review without clipping, and back to 6 when space grows again.
 */
export function useFitChoiceLimit(
  sideRef: RefObject<HTMLElement | null>,
  enabled: boolean,
  depsKey: string,
): 4 | 6 {
  const [limit, setLimit] = useState<4 | 6>(6);

  useLayoutEffect(() => {
    const side = sideRef.current;
    if (!side || !enabled || side.clientHeight === 0) {
      return;
    }

    const measure = () => {
      if (side.clientHeight === 0) return;
      const panels = Array.from(
        side.querySelectorAll<HTMLElement>(":scope > .today-panel"),
      );
      const overflows =
        side.scrollHeight > side.clientHeight + 1 ||
        panels.some((panel) => panel.scrollHeight > panel.clientHeight + 1);

      if (overflows) {
        if (limit !== 4) setLimit(4);
        return;
      }

      if (limit === 4) {
        const lastPanel = panels.at(-1);
        const tile = side.querySelector<HTMLElement>(".record-grid__item");
        const tileHeight = tile ? tile.getBoundingClientRect().height : 48;
        const neededForTwo = (tileHeight + 8) * 2 + 8;
        let spare = side.clientHeight - side.scrollHeight;
        if (lastPanel) {
          const inner =
            lastPanel.querySelector<HTMLElement>("[data-fit-content]");
          if (inner) {
            const panelStyle = window.getComputedStyle(lastPanel);
            const padBottom = parseFloat(panelStyle.paddingBottom) || 0;
            const panelInnerBottom =
              lastPanel.getBoundingClientRect().bottom - padBottom;
            spare = Math.max(
              spare,
              panelInnerBottom - inner.getBoundingClientRect().bottom,
            );
          }
        }
        if (spare >= neededForTwo) {
          setLimit(6);
        }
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
  }, [sideRef, enabled, depsKey, limit]);

  return enabled ? limit : 6;
}
