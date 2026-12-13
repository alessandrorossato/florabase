import { useEffect } from "react";

/** Restore the logical workflow parent after its normal route has rendered. */
export function useCollectionPageReturnFocus(ready: boolean) {
  useEffect(() => {
    if (!ready) return;
    const state: unknown = window.history.state;
    if (
      !state ||
      typeof state !== "object" ||
      !("collectionReturnFocus" in state)
    )
      return;
    const target = state.collectionReturnFocus;
    if (target !== "create" && target !== "extract" && target !== "harvest")
      return;
    const frame = requestAnimationFrame(() => {
      const exact = document.querySelector<HTMLElement>(
        `[data-collection-return="${target}"]`,
      );
      if (exact) {
        exact.focus();
        return;
      }
      if (target === "extract" || target === "harvest") {
        document
          .querySelector<HTMLElement>(
            '.record-header__actions .overflow-trigger, .record-cta-bar button[aria-haspopup="dialog"]',
          )
          ?.focus();
      }
    });
    return () => {
      cancelAnimationFrame(frame);
    };
  }, [ready]);
}
