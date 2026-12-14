import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import { useDismissable } from "./useDismissable";
import "./popover.css";

export interface PopoverControls {
  close: (restoreFocus?: boolean) => void;
}

export interface PopoverProps {
  /** Visible trigger label when triggerContent is not provided. */
  label: string;
  /** Optional custom trigger contents. */
  triggerContent?: ReactNode;
  /** Accessible name override for the trigger button. */
  ariaLabel?: string;
  /** Accessible label for the floating popover surface. */
  panelAriaLabel?: string;
  /** Horizontal alignment of the panel relative to the trigger. */
  align?: "start" | "end";
  disabled?: boolean;
  triggerClassName?: string;
  panelClassName?: string;
  triggerRef?: RefObject<HTMLButtonElement | null>;
  /** Close automatically when a button or link inside the panel is clicked. */
  closeOnAction?: boolean;
  children: ReactNode | ((controls: PopoverControls) => ReactNode);
}

/**
 * Shared dismissable popover built on useDismissable.
 * Closes on outside pointerdown (mouse & touch), Escape, Android Back (controlLayers),
 * and route changes, returning focus to the invoking trigger.
 */
export function Popover({
  label,
  triggerContent,
  ariaLabel,
  panelAriaLabel,
  align = "start",
  disabled = false,
  triggerClassName = "",
  panelClassName = "",
  triggerRef,
  closeOnAction = false,
  children,
}: PopoverProps) {
  const id = useId();
  const internalTrigger = useRef<HTMLButtonElement>(null);
  const trigger = triggerRef ?? internalTrigger;
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [restoreToken, setRestoreToken] = useState(0);
  const [portalHost, setPortalHost] = useState<HTMLElement | null>(null);
  const [position, setPosition] = useState({ left: 12, top: 12 });

  const close = useCallback((restore = false) => {
    setOpen(false);
    if (restore) {
      setRestoreToken((n) => n + 1);
    }
  }, []);

  useLayoutEffect(() => {
    if (restoreToken === 0) return;
    if (trigger.current?.isConnected) {
      trigger.current.focus();
    }
  }, [restoreToken, trigger]);

  const show = () => {
    setPortalHost(
      trigger.current?.closest<HTMLElement>("dialog[open]") ?? document.body,
    );
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const anchor = trigger.current?.getBoundingClientRect();
      const box = panel.current?.getBoundingClientRect();
      if (!anchor || !box) return;
      const preferredLeft =
        align === "end" ? anchor.right - box.width : anchor.left;
      const left = Math.max(
        12,
        Math.min(preferredLeft, window.innerWidth - box.width - 12),
      );
      const below = anchor.bottom + 8;
      const top = Math.max(
        12,
        Math.min(
          below + box.height <= window.innerHeight - 12
            ? below
            : anchor.top - box.height - 8,
          window.innerHeight - box.height - 12,
        ),
      );
      setPosition((current) =>
        current.left === left && current.top === top ? current : { left, top },
      );
    };
    place();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(place);
    if (panel.current) observer?.observe(panel.current);
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open, trigger, align]);

  useDismissable({
    open,
    containerRef: panel,
    triggerRef: trigger,
    onClose: () => {
      setOpen(false);
    },
    priority: 2,
    dismissOnOutsidePointer: true,
    dismissOnEscape: true,
    dismissOnRouteChange: true,
    restoreFocus: true,
  });

  const content =
    typeof children === "function" ? children({ close }) : children;

  const panelNode = open ? (
    <div
      id={id}
      ref={panel}
      role="region"
      aria-label={panelAriaLabel ?? ariaLabel ?? label}
      className={`ui-popover${panelClassName ? ` ${panelClassName}` : ""}`}
      style={{
        left: `${String(position.left)}px`,
        top: `${String(position.top)}px`,
      }}
      onClick={
        closeOnAction
          ? (event) => {
              if (
                event.target instanceof Element &&
                event.target.closest("button, a[href]")
              ) {
                close(true);
              }
            }
          : undefined
      }
    >
      {content}
    </div>
  ) : null;

  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-label={ariaLabel}
        className={`ui-popover__trigger${triggerClassName ? ` ${triggerClassName}` : ""}`}
        onClick={() => {
          if (open) close();
          else show();
        }}
      >
        {triggerContent ?? label}
      </button>
      {panelNode && createPortal(panelNode, portalHost ?? document.body)}
    </>
  );
}
