export interface HighlightRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export type TourCardPlacement =
  "bottom-right" | "top-right" | "bottom-left" | "top-left" | "bottom" | "top";

function escapeAttributeValue(value: string): string {
  if (typeof CSS !== "undefined" && typeof CSS.escape === "function") {
    return CSS.escape(value);
  }
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * Returns the first visible element carrying `data-tour-target="<name>"`.
 * Several elements may share a target name (e.g. desktop rail and phone bar).
 */
export function findVisibleTourTarget(name: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  const selector = `[data-tour-target="${escapeAttributeValue(name)}"]`;
  const candidates = document.querySelectorAll<HTMLElement>(selector);
  for (const element of candidates) {
    if (isElementVisible(element)) {
      return element;
    }
  }
  return null;
}

export function isElementVisible(element: HTMLElement): boolean {
  if (element.closest("[hidden]") !== null) return false;
  if (
    typeof window !== "undefined" &&
    typeof window.getComputedStyle === "function"
  ) {
    const style = window.getComputedStyle(element);
    if (
      style.display === "none" ||
      style.visibility === "hidden" ||
      style.visibility === "collapse"
    ) {
      return false;
    }
  }
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

const RING_PAD = 4;

/** Expands a target rect by 4 px and clamps it inside the viewport to prevent overflow. */
export function computeHighlightRect(
  rect: DOMRect | HighlightRect,
  viewportWidth: number,
  viewportHeight: number,
): HighlightRect {
  const left = Math.max(2, rect.left - RING_PAD);
  const top = Math.max(2, rect.top - RING_PAD);
  const right = Math.min(
    Math.max(viewportWidth - 2, left),
    rect.left + rect.width + RING_PAD,
  );
  const bottom = Math.min(
    Math.max(viewportHeight - 2, top),
    rect.top + rect.height + RING_PAD,
  );
  return {
    top,
    left,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function intersectionArea(a: HighlightRect, b: HighlightRect): number {
  const xOverlap = Math.max(
    0,
    Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left),
  );
  const yOverlap = Math.max(
    0,
    Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top),
  );
  return xOverlap * yOverlap;
}

const PHONE_BREAKPOINT = 640;
const DESKTOP_MARGIN = 16;
const PHONE_MARGIN = 12;
const PHONE_BOTTOM_OFFSET = 76;
const PHONE_TOP_OFFSET = 64;
const TARGET_CLEARANCE = 8;

/**
 * Picks a card placement that does not overlap the highlighted target element,
 * keeping the card above the phone bottom bar at compact widths.
 */
export function chooseCardPlacement(
  targetRect: HighlightRect | null,
  cardSize: { width: number; height: number },
  viewportWidth: number,
  viewportHeight: number,
): TourCardPlacement {
  const isPhone = viewportWidth <= PHONE_BREAKPOINT;
  if (!targetRect) {
    return isPhone ? "bottom" : "bottom-right";
  }

  const expandedTarget: HighlightRect = {
    top: targetRect.top - TARGET_CLEARANCE,
    left: targetRect.left - TARGET_CLEARANCE,
    width: targetRect.width + TARGET_CLEARANCE * 2,
    height: targetRect.height + TARGET_CLEARANCE * 2,
  };

  const cardWidth = Math.min(
    cardSize.width || (isPhone ? viewportWidth - PHONE_MARGIN * 2 : 416),
    viewportWidth - (isPhone ? PHONE_MARGIN * 2 : DESKTOP_MARGIN * 2),
  );
  const cardHeight = cardSize.height || 240;

  const candidates: readonly {
    placement: TourCardPlacement;
    rect: HighlightRect;
  }[] = isPhone
    ? [
        {
          placement: "bottom",
          rect: {
            left: PHONE_MARGIN,
            top: Math.max(
              PHONE_TOP_OFFSET,
              viewportHeight - PHONE_BOTTOM_OFFSET - cardHeight,
            ),
            width: cardWidth,
            height: cardHeight,
          },
        },
        {
          placement: "top",
          rect: {
            left: PHONE_MARGIN,
            top: PHONE_TOP_OFFSET,
            width: cardWidth,
            height: cardHeight,
          },
        },
      ]
    : [
        {
          placement: "bottom-right",
          rect: {
            left: viewportWidth - DESKTOP_MARGIN - cardWidth,
            top: viewportHeight - DESKTOP_MARGIN - cardHeight,
            width: cardWidth,
            height: cardHeight,
          },
        },
        {
          placement: "top-right",
          rect: {
            left: viewportWidth - DESKTOP_MARGIN - cardWidth,
            top: DESKTOP_MARGIN,
            width: cardWidth,
            height: cardHeight,
          },
        },
        {
          placement: "bottom-left",
          rect: {
            left: DESKTOP_MARGIN,
            top: viewportHeight - DESKTOP_MARGIN - cardHeight,
            width: cardWidth,
            height: cardHeight,
          },
        },
        {
          placement: "top-left",
          rect: {
            left: DESKTOP_MARGIN,
            top: DESKTOP_MARGIN,
            width: cardWidth,
            height: cardHeight,
          },
        },
      ];

  let best = candidates[0];
  let bestOverlap = intersectionArea(best.rect, expandedTarget);
  if (bestOverlap === 0) return best.placement;

  for (let i = 1; i < candidates.length; i += 1) {
    const overlap = intersectionArea(candidates[i].rect, expandedTarget);
    if (overlap === 0) return candidates[i].placement;
    if (overlap < bestOverlap) {
      best = candidates[i];
      bestOverlap = overlap;
    }
  }
  return best.placement;
}
