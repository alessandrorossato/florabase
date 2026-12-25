import { useEffect, useRef, useState, type RefObject } from "react";

import { getT } from "../i18n";
import { shellA11yCatalog } from "../i18n/catalogs/shellA11y";

const t = getT(shellA11yCatalog);

/** The page a hash shows: its path without the query and without an Edit dialog suffix. */
export function pageOfHash(hash: string): string {
  return (hash.split("?", 1)[0] ?? "").replace(/\/edit$/, "");
}

/** The routed page's own h1: not a loading placeholder, a dialog or hidden content. */
function pageHeading(root: HTMLElement): HTMLElement | null {
  for (const heading of root.querySelectorAll<HTMLElement>("main h1")) {
    if (
      !heading.closest(
        "[role='status'], dialog:not([role='region']), [role='dialog'], [aria-hidden='true'], [hidden]",
      )
    )
      return heading;
  }
  return null;
}

/** How long after a navigation a late-loading page may still receive focus. */
const focusWindowMs = 10_000;

/**
 * SHELL-A11Y-001 UX-40/41/F-08: reads the routed page's h1 (record pages name their record),
 * keeps `document.title` as "Page · Workspace · Florabase", and after a navigation to another
 * page moves focus to that h1 once it appears. A first load, a tab or filter change on the
 * same page, an open dialog, or a page that placed focus itself keeps focus where it is.
 */
export function usePageTitle(
  root: RefObject<HTMLElement | null>,
  hash: string,
  workspace: string | null,
): string | null {
  const [title, setTitle] = useState<string | null>(null);
  const page = pageOfHash(hash);
  const previousPage = useRef<string | null>(null);

  // Leaving the shell (sign-out, expired session) must not keep the last page's title.
  useEffect(
    () => () => {
      document.title = "Florabase";
    },
    [],
  );

  useEffect(() => {
    const element = root.current;
    if (!element) return;
    const navigated =
      previousPage.current !== null && previousPage.current !== page;
    previousPage.current = page;
    let pending = navigated;
    const startFocus = document.activeElement;
    let focusedHeading: HTMLElement | null = null;
    let movedOn = false;
    let frame = 0;
    const expiry = window.setTimeout(() => {
      pending = false;
    }, focusWindowMs);

    const update = () => {
      const heading = pageHeading(element);
      const text = heading?.textContent.replace(/\s+/g, " ").trim() ?? "";
      setTitle(text || null);
      document.title = !text
        ? "Florabase"
        : workspace && workspace !== text
          ? t("documentTitle.pageInWorkspace", { page: text, workspace })
          : t("documentTitle.page", { page: text });
      if (!pending || !heading || heading === focusedHeading) return;
      // Pages that restore focus themselves (a directory returning to its row) do so in the
      // next frame: decide only after that, and leave their choice alone.
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          focusHeading(heading);
        });
      });
    };

    const focusHeading = (heading: HTMLElement) => {
      if (!pending || !heading.isConnected || heading !== pageHeading(element))
        return;
      const focused = document.activeElement;
      // The guided tour changes the page under its own card and keeps the reader there.
      if (focused?.closest("[data-keeps-focus]")) {
        pending = false;
        return;
      }
      // A page that loads in steps (directory, then record) swaps its h1: follow it while
      // focus is still where the navigation left it or on the previous heading.
      const ours =
        !focused ||
        focused === document.body ||
        (focused === startFocus && !movedOn) ||
        focused === focusedHeading ||
        !focused.isConnected;
      if (!ours) {
        pending = false;
        return;
      }
      if (document.querySelector("dialog[open], [aria-modal='true']")) return;
      if (!heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      focusedHeading = heading;
      heading.focus({ preventScroll: true });
    };

    // Once focus has gone somewhere else it stays the user's, even if it comes back to the link
    // that started the navigation (hiding the side panel does that).
    const leaveFocus = (event: FocusEvent) => {
      const target = event.target as Element;
      if (
        target !== startFocus &&
        target !== focusedHeading &&
        !target.closest("dialog, [aria-modal='true']")
      )
        movedOn = true;
    };
    document.addEventListener("focusin", leaveFocus);

    update();
    const observer = new MutationObserver(update);
    observer.observe(element, {
      childList: true,
      subtree: true,
      characterData: true,
    });
    return () => {
      observer.disconnect();
      document.removeEventListener("focusin", leaveFocus);
      window.clearTimeout(expiry);
      cancelAnimationFrame(frame);
    };
  }, [root, page, workspace]);

  return title;
}
