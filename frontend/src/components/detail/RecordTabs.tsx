import { useEffect, useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { getT } from "../../i18n";
import { componentsCatalog } from "../../i18n/catalogs/components";
import { replaceTabInHash } from "./tabRouting";
import "./detail-redesign.css";

const t = getT(componentsCatalog);

export interface RecordTabItem<T extends string = string> {
  id: T;
  label: string;
  count?: number | null;
}

/**
 * Roving-focus tablist for record detail pages (UI-POLISH-008, R6).
 */
export function RecordTabs<T extends string>({
  tabs,
  activeTab,
  onSelect,
  defaultTab = "overview",
  syncHash = true,
  ariaLabel = t("detail.tabs"),
}: {
  tabs: readonly RecordTabItem<T>[];
  activeTab: T;
  onSelect: (id: T) => void;
  defaultTab?: string;
  syncHash?: boolean;
  ariaLabel?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const listRef = useRef<HTMLDivElement>(null);
  const activeIndex = tabs.findIndex((tab) => tab.id === activeTab);

  // A phone shows the tabs as one scrolling row: keep the current tab in view horizontally
  // without scrolling the page (scrollIntoView would move it vertically too).
  useEffect(() => {
    const list = listRef.current;
    const tab = refs.current[activeIndex];
    if (!list || !tab) return;
    const listBox = list.getBoundingClientRect();
    const tabBox = tab.getBoundingClientRect();
    if (tabBox.left < listBox.left)
      list.scrollLeft -= listBox.left - tabBox.left;
    else if (tabBox.right > listBox.right)
      list.scrollLeft += tabBox.right - listBox.right;
  }, [activeIndex]);

  // F-29: a tab names only a panel that is in the document (pages render the open panel only).
  useLayoutEffect(() => {
    refs.current.forEach((tab, idx) => {
      const panel = `panel-${tabs[idx]?.id ?? ""}`;
      if (tab && document.getElementById(panel))
        tab.setAttribute("aria-controls", panel);
      else tab?.removeAttribute("aria-controls");
    });
  });

  function activate(id: T) {
    if (syncHash) replaceTabInHash(id, defaultTab);
    onSelect(id);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLButtonElement>, idx: number) {
    let next = -1;
    if (event.key === "ArrowRight") next = (idx + 1) % tabs.length;
    else if (event.key === "ArrowLeft")
      next = (idx - 1 + tabs.length) % tabs.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = tabs.length - 1;
    if (next >= 0) {
      event.preventDefault();
      refs.current[next]?.focus();
      activate(tabs[next].id);
    }
  }

  return (
    <div
      ref={listRef}
      className="record-tabs"
      role="tablist"
      aria-label={ariaLabel}
    >
      {tabs.map((tab, idx) => {
        const selected = tab.id === activeTab;
        return (
          <button
            key={tab.id}
            ref={(el) => {
              refs.current[idx] = el;
            }}
            id={`tab-${tab.id}`}
            type="button"
            role="tab"
            aria-selected={selected}
            tabIndex={selected ? 0 : -1}
            className="record-tabs__tab"
            onClick={() => {
              activate(tab.id);
            }}
            onKeyDown={(event) => {
              handleKeyDown(event, idx);
            }}
          >
            <span>{tab.label}</span>
            {typeof tab.count === "number" && (
              <span className="record-tabs__count" aria-hidden="true">
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
