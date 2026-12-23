import { useEffect, useEffectEvent, useRef, useState } from "react";

import { protectedReadsInFlight } from "../auth/api";
import { useAnnounce } from "../components/announcer/context";
import { Icon } from "../components/Icon";
import { getT } from "../i18n";
import { mobileNativeCatalog } from "../i18n/catalogs/mobileNative";
import { lightHaptic } from "../mobile/haptics";
import "./pull-to-refresh.css";

const t = getT(mobileNativeCatalog);

/** The finger travels twice as far as the indicator; past this indicator travel it refreshes. */
export const PULL_THRESHOLD = 64;
const PULL_LIMIT = 96;
const MIN_SPIN_MS = 500;
const MAX_SPIN_MS = 8_000;

/** Content that scrolls or drags by itself, or that a refresh would throw away. */
function pullBlocked(target: EventTarget | null): boolean {
  if (window.scrollY > 0 || !(target instanceof Element)) return true;
  if (!target.closest("#main-content")) return true;
  if (
    document.querySelector(
      "dialog[open], [aria-modal='true'], #main-content form:not([role='search']), .bulk-toolbar",
    )
  )
    return true;
  if (target.closest(".leaflet-container, canvas, input, textarea, select"))
    return true;
  for (
    let element: Element | null = target;
    element && element.id !== "main-content";
    element = element.parentElement
  )
    if (element.scrollTop > 0) return true;
  return false;
}

/**
 * MOBILE-NATIVE-001, Android app only (browsers have their own): pulling a page down from its
 * top reads it again. Every page also re-reads when it is opened, so nothing depends on the
 * gesture alone.
 */
export function PullToRefresh({ onRefresh }: { onRefresh: () => void }) {
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const announce = useAnnounce();
  const timer = useRef<number | undefined>(undefined);

  const refresh = useEffectEvent(() => {
    setRefreshing(true);
    onRefresh();
    const started = Date.now();
    const settle = () => {
      const elapsed = Date.now() - started;
      if (
        elapsed < MIN_SPIN_MS ||
        (protectedReadsInFlight() && elapsed < MAX_SPIN_MS)
      ) {
        timer.current = window.setTimeout(settle, 100);
        return;
      }
      setRefreshing(false);
      announce(t("pullToRefresh.refreshed"));
    };
    timer.current = window.setTimeout(settle, 100);
  });

  useEffect(
    () => () => {
      window.clearTimeout(timer.current);
    },
    [],
  );

  useEffect(() => {
    if (refreshing) return;
    let start: { x: number; y: number } | null = null;
    let travel = 0;
    let pulling = false;
    const stop = () => {
      start = null;
      pulling = false;
      travel = 0;
      setPull(0);
    };
    const begin = (event: TouchEvent) => {
      if (event.touches.length !== 1 || pullBlocked(event.target)) {
        stop();
        return;
      }
      const [touch] = event.touches;
      start = { x: touch.clientX, y: touch.clientY };
    };
    const move = (event: TouchEvent) => {
      if (!start) return;
      const [touch] = event.touches;
      const down = touch.clientY - start.y;
      const across = Math.abs(touch.clientX - start.x);
      if (!pulling) {
        if (Math.max(Math.abs(down), across) < 8) return;
        // The first clear direction decides: up is a scroll, sideways is a row swipe.
        if (down <= across || event.defaultPrevented) {
          start = null;
          return;
        }
        pulling = true;
      }
      if (event.cancelable) event.preventDefault();
      const next = Math.min(PULL_LIMIT, Math.max(0, down / 2));
      if (travel < PULL_THRESHOLD && next >= PULL_THRESHOLD) lightHaptic();
      travel = next;
      setPull(next);
    };
    const end = () => {
      const reached = pulling && travel >= PULL_THRESHOLD;
      stop();
      if (reached) refresh();
    };
    // A listener that can stop scrolling makes the browser wait for it, so it is there only while
    // the page is at its top; everywhere else scrolling never waits for this component.
    let listening = false;
    const listen = () => {
      const atTop = window.scrollY <= 0;
      if (atTop === listening) return;
      listening = atTop;
      if (atTop) window.addEventListener("touchmove", move, { passive: false });
      else window.removeEventListener("touchmove", move);
    };
    listen();
    const root = document.documentElement;
    const overscroll = root.style.overscrollBehaviorY;
    root.style.overscrollBehaviorY = "contain";
    window.addEventListener("scroll", listen, { passive: true });
    window.addEventListener("touchstart", begin, { passive: true });
    window.addEventListener("touchend", end);
    window.addEventListener("touchcancel", stop);
    return () => {
      root.style.overscrollBehaviorY = overscroll;
      window.removeEventListener("scroll", listen);
      window.removeEventListener("touchstart", begin);
      window.removeEventListener("touchmove", move);
      window.removeEventListener("touchend", end);
      window.removeEventListener("touchcancel", stop);
    };
  }, [refreshing]);

  if (pull === 0 && !refreshing) return null;
  const shown = refreshing ? PULL_THRESHOLD : pull;
  return (
    <div
      className="pull-to-refresh"
      data-state={
        refreshing ? "refreshing" : pull >= PULL_THRESHOLD ? "ready" : "pulling"
      }
      role={refreshing ? "status" : undefined}
      style={{
        transform: `translate(-50%, ${String(shown)}px)`,
        opacity: Math.min(1, shown / PULL_THRESHOLD),
      }}
    >
      <span
        className="pull-to-refresh__icon"
        style={
          refreshing
            ? undefined
            : { transform: `rotate(${String(pull * 4)}deg)` }
        }
      >
        <Icon name="refresh" />
      </span>
      {refreshing && (
        <span className="sr-only">{t("pullToRefresh.refreshing")}</span>
      )}
    </div>
  );
}
