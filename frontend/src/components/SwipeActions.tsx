import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import { getT } from "../i18n";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { lightHaptic } from "../mobile/haptics";
import { Icon, type IconName } from "./Icon";
import { PHONE_QUERY } from "./usePhoneWidth";
import "./swipe-actions.css";

const t = getT(mobileNativeCatalog);

export interface SwipeAction {
  label: string;
  icon: IconName;
  onSelect: () => void;
}

/** The row that is open now; opening or touching another one closes it. */
let openRow: { row: Element; close: () => void } | null = null;

/** Travel before a touch counts as a swipe, and the share of the panel that opens it. */
const SLOP = 10;
const OPEN_SHARE = 0.4;

/**
 * MOBILE-NATIVE-001: swiping the row this is placed in towards the start uncovers its quick
 * actions (phones, touch only). It is a shortcut: every action also has a visible control on the
 * record or in "Select records". An idle row costs one hidden element and one passive listener,
 * and its buttons are drawn only once a swipe starts, so long lists keep scrolling freely.
 */
export function SwipeActions({
  label,
  actions,
}: {
  label: string;
  actions: SwipeAction[];
}) {
  const marker = useRef<HTMLSpanElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const offset = useRef(0);
  const [shown, setShown] = useState(false);

  const place = (distance: number, settle: boolean) => {
    const row = marker.current?.parentElement;
    if (!row) return;
    offset.current = distance;
    row.style.transition =
      settle && !window.matchMedia("(prefers-reduced-motion: reduce)").matches
        ? "transform 180ms cubic-bezier(0.2, 0, 0, 1)"
        : "none";
    row.style.transform = distance
      ? `translateX(${String(-distance)}px)`
      : "translateX(0)";
  };
  const close = () => {
    if (openRow?.row === marker.current?.parentElement) openRow = null;
    place(0, true);
    setShown(false);
  };
  const placeRow = useEffectEvent(place);
  const closeRow = useEffectEvent(close);

  useEffect(() => {
    const row = marker.current?.parentElement;
    if (!row) return;
    row.setAttribute("data-swipe-row", "");
    let start: { x: number; y: number; from: number } | null = null;
    let swiping = false;

    const width = () => panel.current?.offsetWidth ?? 0;
    const move = (event: TouchEvent) => {
      if (!start) return;
      const [touch] = event.touches;
      const across = start.x - touch.clientX;
      const down = Math.abs(touch.clientY - start.y);
      if (!swiping) {
        if (Math.max(Math.abs(across), down) < SLOP) return;
        if (down >= Math.abs(across) || (across < 0 && start.from === 0)) {
          finish();
          return;
        }
        swiping = true;
        if (openRow?.row !== row) openRow?.close();
        openRow = {
          row,
          close: () => {
            closeRow();
          },
        };
        setShown(true);
      }
      const limit = width();
      if (limit)
        placeRow(Math.min(limit, Math.max(0, start.from + across)), false);
    };
    const finish = () => {
      row.removeEventListener("touchmove", move);
      row.removeEventListener("touchend", end);
      row.removeEventListener("touchcancel", end);
      start = null;
    };
    const end = () => {
      const from = start?.from ?? 0;
      const swiped = swiping;
      finish();
      swiping = false;
      if (!swiped) return;
      // A swipe that ends on the record's link must not also open the record.
      const swallow = (event: Event) => {
        if (
          event.target instanceof Node &&
          panel.current?.contains(event.target)
        )
          return;
        event.preventDefault();
        event.stopPropagation();
      };
      row.addEventListener("click", swallow, { capture: true, once: true });
      window.setTimeout(() => {
        row.removeEventListener("click", swallow, { capture: true });
      }, 50);
      const limit = width();
      const travelled = offset.current;
      const open =
        from === 0
          ? travelled > limit * OPEN_SHARE
          : travelled > limit * (1 - OPEN_SHARE);
      if (open && limit) {
        placeRow(limit, true);
        if (from === 0) lightHaptic();
      } else closeRow();
    };
    const begin = (event: TouchEvent) => {
      if (event.touches.length !== 1) {
        if (start) end();
        return;
      }
      if (!window.matchMedia(PHONE_QUERY).matches) return;
      const [touch] = event.touches;
      start = { x: touch.clientX, y: touch.clientY, from: offset.current };
      swiping = false;
      row.addEventListener("touchmove", move, { passive: true });
      row.addEventListener("touchend", end);
      row.addEventListener("touchcancel", end);
    };
    row.addEventListener("touchstart", begin, { passive: true });
    return () => {
      finish();
      row.removeEventListener("touchstart", begin);
      row.removeAttribute("data-swipe-row");
      row.style.transform = "";
      row.style.transition = "";
      if (openRow?.row === row) openRow = null;
    };
  }, []);

  // The list hides what is past its edge only while a row is open, so menus are never cut. Set on
  // the element: a wider page would push the bottom bar away, whatever the list's own styles say.
  useLayoutEffect(() => {
    if (!shown) return;
    const row = marker.current?.parentElement;
    const list = row?.parentElement;
    row?.setAttribute("data-swipe-open", "");
    list?.style.setProperty("overflow-x", "clip");
    const away = (event: Event) => {
      if (event.target instanceof Node && row?.contains(event.target)) return;
      closeRow();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRow();
    };
    const leave = () => {
      closeRow();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("keydown", escape);
    window.addEventListener("hashchange", leave);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("keydown", escape);
      window.removeEventListener("hashchange", leave);
      row?.removeAttribute("data-swipe-open");
      list?.style.removeProperty("overflow-x");
      // At rest the row has no transform, so nothing inside it is positioned against it.
      if (row) row.style.transform = "";
    };
  }, [shown]);

  return (
    <>
      <span hidden ref={marker} />
      {shown && (
        <div
          ref={panel}
          className="swipe-actions"
          role="group"
          aria-label={t("rowActions.actionsFor", { label })}
        >
          {actions.map((action) => (
            <button
              key={action.label}
              type="button"
              className="swipe-actions__button"
              onClick={(event) => {
                event.stopPropagation();
                close();
                action.onSelect();
              }}
            >
              <Icon name={action.icon} />
              {action.label}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
