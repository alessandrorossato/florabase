import { useLayoutEffect, type RefObject } from "react";

/**
 * A notice with a Retry button goes away when the read succeeds. If the button still has the
 * focus then, the focus moves to the heading of the surrounding dialog or page instead of being
 * lost on `<body>`.
 */
export function useFocusAfterRemoval(ref: RefObject<HTMLElement | null>) {
  useLayoutEffect(() => {
    const element = ref.current;
    return () => {
      if (!element?.contains(document.activeElement)) return;
      const heading = (
        element.closest("[role='dialog'], dialog, main") ??
        document.querySelector("main")
      )?.querySelector<HTMLElement>("h1, h2");
      if (!heading) return;
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      heading.focus({ preventScroll: true });
    };
  }, [ref]);
}
