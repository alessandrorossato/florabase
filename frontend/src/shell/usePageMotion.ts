import { useLayoutEffect, useRef, type RefObject } from "react";

import { PHONE_QUERY } from "../components/usePhoneWidth";
import { pageOfHash } from "./usePageTitle";

export type PageMotion = "forward" | "back" | "fade";

function depth(page: string): number {
  return page.split("/").filter((part) => part && part !== "#").length;
}

/**
 * MOBILE-NATIVE-001: how a phone page arrives. Opening something inside another page moves
 * forward, returning moves back, and changing section only fades. `visited` is the way to `from`.
 */
export function pageMotion(
  from: string,
  to: string,
  visited: readonly string[],
): PageMotion {
  const change = depth(to) - depth(from);
  if (change === 0 && depth(to) <= 1) return "fade";
  if (visited.at(-1) === to || change < 0) return "back";
  return "forward";
}

const DISTANCE = 28;

/** Animates each new page into place on a phone; nothing moves with reduced motion. */
export function usePageMotion(
  content: RefObject<HTMLElement | null>,
  hash: string,
): void {
  const page = pageOfHash(hash);
  const shown = useRef(page);
  const visited = useRef<string[]>([]);
  useLayoutEffect(() => {
    const from = shown.current;
    if (from === page) return;
    shown.current = page;
    const motion = pageMotion(from, page, visited.current);
    if (visited.current.at(-1) === page) visited.current.pop();
    else visited.current = [...visited.current.slice(-30), from];
    const element = content.current;
    if (
      !element ||
      typeof element.animate !== "function" ||
      !window.matchMedia(PHONE_QUERY).matches ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const offset =
      motion === "fade" ? 0 : motion === "forward" ? DISTANCE : -DISTANCE;
    const animation = element.animate(
      [
        { opacity: 0, transform: `translateX(${String(offset)}px)` },
        { opacity: 1, transform: "none" },
      ],
      { duration: 220, easing: "cubic-bezier(0.2, 0, 0, 1)" },
    );
    return () => {
      animation.cancel();
    };
  }, [content, page]);
}
