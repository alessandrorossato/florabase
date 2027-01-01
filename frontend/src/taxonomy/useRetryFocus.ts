import { useCallback, useLayoutEffect, useRef, type RefObject } from "react";

/**
 * Retry disappears while the page reads again. Focus then follows the answer: to the element that
 * reports it, or to `fallback` while there is none. A reader who has moved on is left alone.
 */
export function useRetryFocus(
  state: { status: string },
  fallback?: RefObject<HTMLElement | null>,
): {
  retried: () => void;
  report: (element: HTMLElement | null) => void;
} {
  const reported = useRef<HTMLElement | null>(null);
  const placed = useRef<Element | null>(null);
  const retrying = useRef(false);
  useLayoutEffect(() => {
    if (!retrying.current) return;
    const active = document.activeElement;
    if (
      active === null ||
      active === document.body ||
      active === placed.current
    ) {
      const target = reported.current ?? fallback?.current ?? null;
      target?.focus();
      placed.current = target;
    }
    if (state.status !== "loading") {
      retrying.current = false;
      placed.current = null;
    }
  }, [state, fallback]);
  const retried = useCallback(() => {
    retrying.current = true;
  }, []);
  const report = useCallback((element: HTMLElement | null) => {
    reported.current = element;
  }, []);
  return { retried, report };
}
