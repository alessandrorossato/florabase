import { dismissDialogControlLayer } from "./controlLayers";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from "react";

function focusableControls(element: HTMLDialogElement | null) {
  return Array.from(
    element?.querySelectorAll<HTMLElement>(
      "a[href], button, input, select, textarea, [tabindex]",
    ) ?? [],
  ).filter(
    (control) =>
      control.tabIndex >= 0 &&
      !control.matches(":disabled, input[type='hidden']") &&
      !control.closest("[hidden], [inert], [aria-hidden='true']") &&
      getComputedStyle(control).display !== "none" &&
      getComputedStyle(control).visibility !== "hidden",
  );
}

function isOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
  if (event.target !== event.currentTarget) return false;
  const bounds = event.currentTarget.getBoundingClientRect();
  return (
    event.clientX < bounds.left ||
    event.clientX > bounds.right ||
    event.clientY < bounds.top ||
    event.clientY > bounds.bottom
  );
}

/** Native modal focus handling, Escape, and return to the invoking control. */
export function TaskDialog({
  id,
  title,
  onClose,
  children,
  className,
  dismissOnBackdrop = false,
  dismissOnRouteChange = false,
  returnFocusTo,
  fallbackFocusTo,
  modal = true,
  describedBy,
}: {
  id?: string;
  title: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  dismissOnBackdrop?: boolean;
  dismissOnRouteChange?: boolean;
  returnFocusTo?: RefObject<HTMLElement | null>;
  fallbackFocusTo?: RefObject<HTMLElement | null>;
  modal?: boolean;
  describedBy?: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  const pressedInside = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
    if (returnFocusTo?.current) returnFocus.current = returnFocusTo.current;
  });

  useEffect(() => {
    // Only non-blocking backdrop-dismissable sheets may auto-close on route change.
    if (!dismissOnRouteChange || !dismissOnBackdrop) return;
    const handleRoute = () => {
      onCloseRef.current();
    };
    window.addEventListener("hashchange", handleRoute);
    window.addEventListener("popstate", handleRoute);
    return () => {
      window.removeEventListener("hashchange", handleRoute);
      window.removeEventListener("popstate", handleRoute);
    };
  }, [dismissOnRouteChange, dismissOnBackdrop]);

  const removal = useRef({ modal, fallbackFocusTo });
  useLayoutEffect(() => {
    removal.current = { modal, fallbackFocusTo };
  });
  // When an asynchronous update (a save completing) removes a modal dialog that holds
  // focus, return focus in that same commit: the passive cleanup below runs a task
  // later and would leave focus on <body> in between. Unmount only, and only while
  // focus is inside, so React's own post-commit focus restoration cannot undo it.
  useLayoutEffect(
    () => () => {
      const element = dialog.current;
      const { modal: wasModal, fallbackFocusTo: fallback } = removal.current;
      if (!wasModal || !element?.contains(document.activeElement)) return;
      const target = returnFocus.current;
      (target?.isConnected && !element.contains(target)
        ? target
        : fallback?.current?.isConnected
          ? fallback.current
          : null
      )?.focus();
    },
    [],
  );

  useEffect(() => {
    const element = dialog.current;
    const fallback = fallbackFocusTo?.current;
    if (!element) return;
    if (!modal) {
      element.setAttribute("open", "");
      return;
    }
    if (element.open) element.removeAttribute("open");
    returnFocus.current =
      returnFocusTo?.current ??
      (document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null);
    if (typeof element.showModal === "function") element.showModal();
    else element.setAttribute("open", "");
    const initialFocus =
      element.querySelector<HTMLElement>(
        "[autofocus]:not(:disabled), [data-autofocus]:not(:disabled)",
      ) ?? focusableControls(element).at(0);
    initialFocus?.focus();
    return () => {
      if (typeof element.close === "function") element.close();
      else element.removeAttribute("open");
      const target = returnFocus.current;
      (target?.isConnected
        ? target
        : fallback?.isConnected
          ? fallback
          : null
      )?.focus();
    };
  }, [returnFocusTo, fallbackFocusTo, modal]);

  return (
    <dialog
      id={id}
      aria-label={title}
      aria-describedby={describedBy}
      aria-modal={modal || undefined}
      role={modal ? "dialog" : "region"}
      className={`task-dialog${className ? ` ${className}` : ""}`}
      ref={dialog}
      onPointerDown={(event) => {
        pressedInside.current = !isOnBackdrop(event);
      }}
      onClick={(event) => {
        // A text selection dragged out of a field ends as a click on the backdrop.
        const draggedOut = pressedInside.current;
        pressedInside.current = false;
        if (dismissOnBackdrop && !draggedOut && isOnBackdrop(event)) onClose();
      }}
      onCancel={(event) => {
        event.preventDefault();
        // React re-dispatches a nested (portalled) dialog's cancel through this one.
        if (event.target !== event.currentTarget) return;
        if (!dismissDialogControlLayer(event.currentTarget)) onClose();
      }}
      onKeyDown={(event) => {
        if (!modal || event.defaultPrevented) return;
        if (event.key === "Escape") {
          event.preventDefault();
          onClose();
        }
        if (event.key !== "Tab") return;
        const focusable = focusableControls(dialog.current);
        const first = focusable.at(0);
        const last = focusable.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      {children}
      <div className="controls-overlay-host" data-controls-overlay-host="" />
    </dialog>
  );
}
