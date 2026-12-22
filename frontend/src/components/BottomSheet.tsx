import {
  useId,
  useRef,
  type ComponentProps,
  type PointerEvent,
  type ReactNode,
} from "react";

import { Icon } from "./Icon";
import { TaskDialog } from "./TaskDialog";
import { getT } from "../i18n";
import { componentsCatalog } from "../i18n/catalogs/components";
import "./bottom-sheet.css";
const t = getT(componentsCatalog);

/** A downward drag this far (px) on the handle or header closes the sheet. */
export const SWIPE_CLOSE_DISTANCE = 96;

/**
 * MOBILE-UX-001 shared sheet. A `TaskDialog` (focus, Escape, backdrop, Back) that sits at the
 * bottom of a phone with a drag handle, a header with a Close button, a scrolling body and an
 * optional sticky footer; at desktop widths it is a centred dialog. Swiping down on the handle
 * or header closes it; the Close button and Escape are the accessible equivalents.
 */
export function BottomSheet({
  title,
  onClose,
  children,
  footer,
  headerActions,
  className = "",
  dismissOnBackdrop = true,
  ...dialog
}: Omit<ComponentProps<typeof TaskDialog>, "dismissOnBackdrop"> & {
  footer?: ReactNode;
  /** Extra header controls, before Close. */
  headerActions?: ReactNode;
  dismissOnBackdrop?: boolean;
}) {
  const hintId = useId();
  const drag = useRef<{ y: number; sheet: HTMLElement } | null>(null);
  const start = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || (event.target as Element).closest("button"))
      return;
    const sheet = event.currentTarget.closest("dialog");
    if (!sheet) return;
    drag.current = { y: event.clientY, sheet };
    sheet.style.transition = "none";
    // jsdom has no pointer capture; real browsers keep the drag on the handle.
    if ("setPointerCapture" in event.currentTarget)
      event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    const distance = Math.max(0, event.clientY - drag.current.y);
    drag.current.sheet.style.transform = `translateY(${String(distance)}px)`;
  };
  const end = (event: PointerEvent<HTMLElement>) => {
    if (!drag.current) return;
    const { y, sheet } = drag.current;
    drag.current = null;
    sheet.style.transform = "";
    sheet.style.transition = "";
    if (event.clientY - y >= SWIPE_CLOSE_DISTANCE) onClose();
  };
  const dragHandlers = {
    onPointerDown: start,
    onPointerMove: move,
    onPointerUp: end,
    onPointerCancel: end,
  };
  return (
    <TaskDialog
      describedBy={hintId}
      {...dialog}
      title={title}
      onClose={onClose}
      dismissOnBackdrop={dismissOnBackdrop}
      className={`bottom-sheet ${className}`.trim()}
    >
      <p id={hintId} hidden>
        {t("bottomSheet.closeHint")}
      </p>
      <div
        className="bottom-sheet__handle"
        aria-hidden="true"
        data-testid="bottom-sheet-handle"
        {...dragHandlers}
      />
      <div className="bottom-sheet__header" {...dragHandlers}>
        <h2>{title}</h2>
        {headerActions}
        <button
          type="button"
          className="button--quiet bottom-sheet__close"
          aria-label={t("bottomSheet.close")}
          onClick={onClose}
        >
          <Icon name="close" />
        </button>
      </div>
      <div className="bottom-sheet__body">{children}</div>
      {footer && <div className="bottom-sheet__footer">{footer}</div>}
    </TaskDialog>
  );
}
