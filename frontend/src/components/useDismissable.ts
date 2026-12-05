import { useEffect, useRef, type RefObject } from "react";
import { registerControlLayer } from "./controlLayers";

export type DismissReason = "outside" | "escape" | "route";

export interface UseDismissableOptions {
  open: boolean;
  /** Surface container (pointerdown/focus inside does not dismiss). */
  containerRef: RefObject<HTMLElement | null>;
  /** Optional trigger element (excluded from outside checks; receives focus return). */
  triggerRef?: RefObject<HTMLElement | null>;
  onClose: (reason?: DismissReason) => void;
  /** Escape priority in controlLayers (2 = popover/menu, 3 = combobox/picker). */
  priority?: number;
  /** Close on outside document pointerdown (mouse & touch). Default true. */
  dismissOnOutsidePointer?: boolean;
  /** Close when focus moves outside container & trigger (e.g. Tab). Default false. */
  dismissOnOutsideFocus?: boolean;
  /** Close on Escape via registerControlLayer. Default true. */
  dismissOnEscape?: boolean;
  /** Close on window hashchange / popstate. Default true. */
  dismissOnRouteChange?: boolean;
  /** Restore focus to triggerRef when closed via Escape or outside pointerdown. Default true. */
  restoreFocus?: boolean | "escape-only";
  /** Optional predicate to ignore specific outside targets (e.g. portalled modal). */
  ignoreTarget?: (target: EventTarget | null) => boolean;
}

/**
 * Shared dismissal hook for popovers, menus, pickers, and non-blocking overlays.
 * Handles outside pointerdown (mouse & touch), control-layer Escape, route changes
 * (hashchange/popstate), and focus restoration to the invoking trigger.
 */
export function useDismissable({
  open,
  containerRef,
  triggerRef,
  onClose,
  priority = 2,
  dismissOnOutsidePointer = true,
  dismissOnOutsideFocus = false,
  dismissOnEscape = true,
  dismissOnRouteChange = true,
  restoreFocus = true,
  ignoreTarget,
}: UseDismissableOptions): void {
  const onCloseRef = useRef(onClose);
  const ignoreRef = useRef(ignoreTarget);

  useEffect(() => {
    onCloseRef.current = onClose;
    ignoreRef.current = ignoreTarget;
  });

  useEffect(() => {
    if (!open) return;

    const focusTrigger = () => {
      if (restoreFocus !== true) return;
      const trigger = triggerRef?.current;
      if (!trigger?.isConnected) return;
      trigger.focus();
      requestAnimationFrame(() => {
        if (document.activeElement === document.body && trigger.isConnected) {
          trigger.focus();
        }
      });
    };

    const isOutside = (target: EventTarget | null): boolean => {
      if (ignoreRef.current?.(target)) return false;
      if (!(target instanceof Node)) return false;
      if (containerRef.current?.contains(target)) return false;
      if (triggerRef?.current?.contains(target)) return false;
      return true;
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (!isOutside(event.target)) return;
      onCloseRef.current("outside");
      // Restore focus on outside mouse dismissal only; on touch, restoring focus
      // to an off-screen trigger can jump the viewport or show a stray focus ring.
      if (event.pointerType === "mouse") {
        focusTrigger();
      }
    };

    const handleFocusIn = (event: FocusEvent) => {
      if (!isOutside(event.target)) return;
      // Focus-driven dismissal (for example Tab) preserves the chosen destination.
      onCloseRef.current("outside");
    };

    const handleRouteChange = () => {
      onCloseRef.current("route");
    };

    if (dismissOnOutsidePointer) {
      document.addEventListener("pointerdown", handlePointerDown);
    }
    if (dismissOnOutsideFocus) {
      document.addEventListener("focusin", handleFocusIn);
    }
    if (dismissOnRouteChange) {
      window.addEventListener("hashchange", handleRouteChange);
      window.addEventListener("popstate", handleRouteChange);
    }

    const unregister =
      dismissOnEscape && containerRef.current
        ? registerControlLayer({
            element: containerRef.current,
            priority,
            dismiss: () => {
              onCloseRef.current("escape");
              if (restoreFocus && triggerRef?.current?.isConnected) {
                triggerRef.current.focus();
              }
            },
          })
        : undefined;

    return () => {
      if (dismissOnOutsidePointer) {
        document.removeEventListener("pointerdown", handlePointerDown);
      }
      if (dismissOnOutsideFocus) {
        document.removeEventListener("focusin", handleFocusIn);
      }
      if (dismissOnRouteChange) {
        window.removeEventListener("hashchange", handleRouteChange);
        window.removeEventListener("popstate", handleRouteChange);
      }
      unregister?.();
    };
  }, [
    open,
    containerRef,
    triggerRef,
    priority,
    dismissOnOutsidePointer,
    dismissOnOutsideFocus,
    dismissOnEscape,
    dismissOnRouteChange,
    restoreFocus,
  ]);
}
