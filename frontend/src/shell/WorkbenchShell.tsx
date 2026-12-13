import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { useAppearance } from "../appearance/theme";
import { BottomSheet } from "../components/BottomSheet";
import { Icon } from "../components/Icon";
import { isFreshDirectoryNavigation } from "../components/recordNavigation";
import { OverflowMenu } from "../components/ReferenceUI";
import { TaskDialog } from "../components/TaskDialog";
import { ThemeControl } from "../components/ThemeControl";
import { CommandPalette } from "./CommandPalette";
import { useServerCapability } from "../mobile/capabilities";
import { installBackButton } from "../mobile/backButton";
import { lightHaptic } from "../mobile/haptics";
import { isNativeShell } from "../mobile/runtime";
import { requestNativeScan } from "../mobile/scanRequest";
import { syncSystemBars } from "../mobile/systemBars";
import { useOutboxWaitingCount } from "../field-capture/outbox/context";
import { RecordSheet } from "./RecordSheet";
import { SavedViewRemoval } from "./SavedViewRemoval";
import {
  createActions,
  currentLink,
  destinationOfHash,
  isWorkspaceHome,
  phoneBarWorkspaces,
  sectionOfHash,
  workspaceOf,
  workspaces,
  type Section,
  type Workspace,
  type WorkspaceId,
} from "./navigation";
import { useSavedViewLinks, type SavedViewLink } from "./useSavedViewLinks";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
const t = getT(shellCatalog);

// MOBILE-005: post-scan quick actions and "Scan next label" (Android app only, lazily loaded).
const NativeScanLayer = lazy(() =>
  import("../mobile/NativeLabelScan").then((module) => ({
    default: module.NativeScanLayer,
  })),
);
// MOBILE-006: "Add shared photo" sheet for Android ACTION_SEND (Android app only, lazily loaded).
const NativeShareLayer = lazy(() =>
  import("../mobile/NativeShareSheet").then((module) => ({
    default: module.NativeShareLayer,
  })),
);

const panelPreferenceKey = "florabase.workbench.panel-collapsed.v1";

// Record pages (a specimen sheet) start with the panel collapsed so the record has the
// width (M8 R1). Opening the panel from the rail on that page keeps it open there.
const recordPagePattern =
  /^#\/(seeds|sowings|plants|plant-groups|harvests|suppliers|orders|locations|identities)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[?/]|$)/i;

function readCollapsed() {
  try {
    return window.localStorage.getItem(panelPreferenceKey) === "true";
  } catch {
    return false;
  }
}

function plainClick(event: MouseEvent) {
  return !(
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

function isEditable(target: EventTarget | null) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

const shortcutLabel =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? "⌘K"
    : t("workbenchShell.ctrlK");

const savedViewLimit = 5;
const demoHiddenSettingsSections: ReadonlySet<Section> = new Set<Section>([
  "account",
  "media-settings",
  "import-export",
]);

function filterWorkspaceForDemo(
  workspace: Workspace,
  demoReadOnly: boolean,
): Workspace {
  if (!demoReadOnly || workspace.id !== "settings") return workspace;
  return {
    ...workspace,
    destinations: workspace.destinations.filter(
      (item) => !demoHiddenSettingsSections.has(item.section),
    ),
  };
}

/** The sections of one workspace, with sub-destinations, as a list of links. */
function WorkspaceLinks({
  workspace,
  section,
  hash,
  follow,
  savedViews = [],
  onRemoveView,
  onOpenMobileSavedViews,
}: {
  workspace: Workspace;
  section: Section;
  hash: string;
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
  /** Saved views appear as sub-items of the section that owns them. */
  savedViews?: SavedViewLink[];
  onRemoveView?: (view: SavedViewLink, trigger: HTMLButtonElement) => void;
  /** Phone-only pill in the section strip when this workspace has saved views. */
  onOpenMobileSavedViews?: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  return (
    <ul className="wb-links">
      {workspace.destinations.map((item) => {
        const current = currentLink(item, section, hash);
        const href = `#/${item.section}`;
        const views = savedViews.filter(
          (view) => sectionOfHash(view.href) === item.section,
        );
        const capped = views.length > savedViewLimit;
        const shown =
          capped && expanded !== item.section
            ? views.slice(0, savedViewLimit)
            : views;
        return (
          <li key={item.section}>
            <a
              href={href}
              className="wb-link navigation-link"
              aria-current={current.section ? "page" : undefined}
              onClick={(event) => {
                follow(event, href);
              }}
            >
              <Icon name={item.icon} shell />
              <span>{item.label}</span>
            </a>
            {item.children && (
              <ul className="wb-sublinks">
                {item.children.map((child) => (
                  <li key={child.href}>
                    <a
                      href={child.href}
                      className="wb-sublink"
                      aria-current={
                        current.child === child ? "page" : undefined
                      }
                      onClick={(event) => {
                        follow(event, child.href);
                      }}
                    >
                      {child.label}
                    </a>
                  </li>
                ))}
              </ul>
            )}
            {views.length > 0 && (
              <ul
                className="wb-sublinks wb-saved"
                aria-label={t("workbenchShell.savedViews", {
                  label: item.label,
                })}
              >
                {shown.map((view) => (
                  <li key={view.id} className="wb-saved__item">
                    <a
                      href={view.href}
                      className="wb-sublink"
                      data-current={hash === view.href || undefined}
                      onClick={(event) => {
                        follow(event, view.href);
                      }}
                    >
                      <Icon name="saved-views" />
                      <span className="wb-saved__name">{view.name}</span>
                    </a>
                    {onRemoveView && (
                      <button
                        type="button"
                        className="button--quiet wb-saved__remove"
                        aria-label={t("workbenchShell.removeSavedView", {
                          name: view.name,
                        })}
                        title={t("workbenchShell.removeSavedViewPlain")}
                        onClick={(event) => {
                          onRemoveView(view, event.currentTarget);
                        }}
                      >
                        <Icon name="close" />
                      </button>
                    )}
                  </li>
                ))}
                {capped && (
                  <li>
                    <button
                      type="button"
                      className="button--quiet wb-group__more"
                      aria-expanded={expanded === item.section}
                      onClick={() => {
                        setExpanded((value) =>
                          value === item.section ? null : item.section,
                        );
                      }}
                    >
                      {expanded === item.section
                        ? t("workbenchShell.showFewer")
                        : t("workbenchShell.showAllSavedViews", {
                            length: String(views.length),
                          })}
                    </button>
                  </li>
                )}
              </ul>
            )}
          </li>
        );
      })}
      {onOpenMobileSavedViews && (
        <li className="wb-mobile-saved-item">
          <button
            type="button"
            className="wb-link wb-mobile-saved-trigger"
            aria-haspopup="dialog"
            onClick={onOpenMobileSavedViews}
          >
            <Icon name="saved-views" shell />
            <span>{t("workbenchShell.savedViewsTrigger")}</span>
          </button>
        </li>
      )}
    </ul>
  );
}

/** A labelled list of plain links (Saved views, Recent) inside the panel or a sheet. */
function LinkGroup({
  label,
  items,
  follow,
  limit,
  moreLabel,
}: {
  label: string;
  items: { key: string; href: string; name: string; detail?: string }[];
  follow: (event: MouseEvent<HTMLAnchorElement>, href: string) => void;
  /** Show this many, then a disclosure for the rest (accounts with many items). */
  limit?: number;
  moreLabel?: (count: number) => string;
}) {
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  if (!items.length) return null;
  const capped = limit !== undefined && items.length > limit;
  const shown = capped && !expanded ? items.slice(0, limit) : items;
  return (
    <nav className="wb-group" aria-label={label}>
      <p className="wb-group__title" aria-hidden="true">
        {label}
      </p>
      <ul id={listId}>
        {shown.map((item) => (
          <li key={item.key}>
            <a
              href={item.href}
              onClick={(event) => {
                follow(event, item.href);
              }}
            >
              <span className="wb-group__name">{item.name}</span>
              {item.detail && (
                <span className="wb-group__detail">{item.detail}</span>
              )}
            </a>
          </li>
        ))}
      </ul>
      {capped && (
        <button
          type="button"
          className="button--quiet wb-group__more"
          aria-expanded={expanded}
          aria-controls={listId}
          onClick={() => {
            setExpanded((value) => !value);
          }}
        >
          {expanded
            ? t("workbenchShell.showFewer")
            : (moreLabel?.(items.length) ??
              t("workbenchShell.showAll", { length: String(items.length) }))}
        </button>
      )}
    </nav>
  );
}

/**
 * Florabase Next Workbench shell. A rail of workspaces (a vertical tablist)
 * switches the context panel without navigating, like an activity bar; the
 * panel holds global tools, the workspace's sections and the account. Below
 * 48rem the rail becomes a header with a section strip plus a bottom bar of
 * workspaces. Routes, history and the page content are owned by App.
 */
export function WorkbenchShell({
  section,
  hash,
  signedInAs,
  signingOut,
  signOutDisabled = false,
  demoReadOnly = false,
  onSignOut,
  onNavigate,
  children,
}: {
  section: Section;
  hash: string;
  signedInAs: string;
  signingOut: boolean;
  signOutDisabled?: boolean;
  demoReadOnly?: boolean;
  onSignOut: () => void;
  onNavigate: (href: string) => void;
  children: ReactNode;
}) {
  const routeWorkspace = workspaceOf(section);
  const outboxWaitingCount = useOutboxWaitingCount();
  // A panel choice lasts until the next navigation; then the panel shows the
  // workspace of the page that was opened.
  const [panelChoice, setPanelChoice] = useState<{
    from: string;
    id: WorkspaceId;
  } | null>(null);
  const panelId =
    panelChoice?.from === hash ? panelChoice.id : routeWorkspace.id;
  const setPanelId = (id: WorkspaceId) => {
    setPanelChoice({ from: hash, id });
  };
  const [storedCollapsed, setCollapsed] = useState(readCollapsed);
  const collapsed =
    storedCollapsed ||
    (recordPagePattern.test(hash) && panelChoice?.from !== hash);
  const savedViews = useSavedViewLinks();
  const [removal, setRemoval] = useState<SavedViewLink | null>(null);
  const removalTrigger = useRef<HTMLElement | null>(null);
  const requestRemoval = (view: SavedViewLink, trigger: HTMLButtonElement) => {
    removalTrigger.current = trigger;
    setRemoval(view);
  };
  // After a delete the row (and its remove button) disappears; the dialog returns focus to the
  // owning section link instead, so it never falls to <body>.
  const focusOwningSection = () => {
    const sectionLink = removalTrigger.current
      ?.closest(".wb-saved")
      ?.parentElement?.querySelector<HTMLElement>(":scope > .wb-link");
    if (sectionLink) removalTrigger.current = sectionLink;
  };
  // Recently opened section-level destinations in this session (never records,
  // never stored). Updated while rendering when the route changes.
  const [recentState, setRecentState] = useState<{
    hash: string;
    items: { label: string; href: string }[];
  }>({ hash: "", items: [] });
  if (recentState.hash !== hash) {
    const entry = destinationOfHash(hash);
    setRecentState({
      hash,
      items: entry
        ? [
            { label: entry.label, href: entry.href },
            ...recentState.items.filter((item) => item.href !== entry.href),
          ].slice(0, 6)
        : recentState.items,
    });
  }
  const currentHref = destinationOfHash(hash)?.href;
  const recent = recentState.items
    .filter((item) => item.href !== currentHref)
    .slice(0, 4)
    .map((item) => ({ key: item.href, href: item.href, name: item.label }));
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [recordOpen, setRecordOpen] = useState(false);
  const recordReturn = useRef<HTMLElement | null>(null);
  const [sheet, setSheet] = useState<"more" | "saved-views" | null>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const railSearch = useRef<HTMLButtonElement>(null);
  const mobileSearch = useRef<HTMLButtonElement>(null);
  const paletteReturn = useRef<HTMLElement | null>(null);
  const tabs = useRef<Record<string, HTMLButtonElement | null>>({});
  const sidebar = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLElement>(null);
  const bottombar = useRef<HTMLElement>(null);
  const panel =
    workspaces.find((item) => item.id === panelId) ?? routeWorkspace;

  // Publish how much of the viewport the pinned phone header and bottom bar cover, so the
  // document's scroll-padding keeps focused and scrolled-to content clear of them.
  useEffect(() => {
    const root = document.documentElement;
    const measure = () => {
      const header = sidebar.current;
      const bar = bottombar.current;
      // Compare with the layout viewport (clientWidth/clientHeight), which excludes a
      // classic scrollbar; window.innerWidth includes it, so a full-width phone header
      // looked narrower than the window and was missed (QA P1). Publish the measured
      // geometry, rounded up, so fractional bars are fully covered.
      const viewportWidth = root.clientWidth;
      const viewportHeight = root.clientHeight;
      const headerBox = header?.getBoundingClientRect();
      const top =
        header &&
        headerBox &&
        getComputedStyle(header).position === "sticky" &&
        headerBox.left <= 0.5 &&
        headerBox.right >= viewportWidth - 0.5 &&
        headerBox.height < viewportHeight / 2
          ? Math.ceil(headerBox.height)
          : 0;
      const barBox = bar?.getBoundingClientRect();
      const bottom =
        bar &&
        barBox &&
        barBox.height > 0 &&
        getComputedStyle(bar).position === "fixed"
          ? Math.max(0, Math.ceil(viewportHeight - barBox.top))
          : 0;
      root.style.setProperty("--wb-obscured-top", `${String(top)}px`);
      root.style.setProperty("--wb-obscured-bottom", `${String(bottom)}px`);
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    if (sidebar.current) observer?.observe(sidebar.current);
    if (bottombar.current) observer?.observe(bottombar.current);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
      root.style.removeProperty("--wb-obscured-top");
      root.style.removeProperty("--wb-obscured-bottom");
    };
  }, []);

  // MOBILE-UX-001: the status bar (Android) and theme-color (PWA) follow the header colour.
  const { palette, effectiveAppearance } = useAppearance();
  useEffect(() => {
    syncSystemBars(rail.current);
  }, [palette, effectiveAppearance]);

  // MOBILE-UX-001: Android Back closes the innermost layer, then goes back, then exits.
  const [exitHint, setExitHint] = useState(false);
  useEffect(() => {
    if (!isNativeShell()) return;
    let timer: number | undefined;
    const uninstall = installBackButton(() => {
      setExitHint(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        setExitHint(false);
      }, 2000);
    });
    return () => {
      uninstall();
      window.clearTimeout(timer);
    };
  }, []);

  // MOBILE-UX-001: the phone section strip scrolls the current page's pill into view.
  useLayoutEffect(() => {
    const container = strip.current;
    const current = container
      ?.querySelector('.wb-links [aria-current="page"]')
      ?.closest(".wb-links > li")
      ?.querySelector<HTMLElement>(".wb-link");
    if (
      !container ||
      !current ||
      container.scrollWidth <= container.clientWidth
    )
      return;
    const box = container.getBoundingClientRect();
    const pill = current.getBoundingClientRect();
    container.scrollLeft +=
      pill.left + pill.width / 2 - (box.left + box.width / 2);
  }, [hash, panelId]);

  // MOBILE-UX-001 scroll restoration: Back returns to where the page was left. Positions are
  // kept for this session only; forward navigation still starts at the top (App).
  const scrollPositions = useRef(new Map<string, number>());
  const scrolledHash = useRef(hash);
  const poppedHistory = useRef(false);
  useEffect(() => {
    const record = () => {
      scrollPositions.current.set(scrolledHash.current, window.scrollY);
    };
    const popped = (event: Event) => {
      if (isFreshDirectoryNavigation(event)) return;
      poppedHistory.current = true;
    };
    window.addEventListener("scroll", record, { passive: true });
    window.addEventListener("popstate", popped);
    return () => {
      window.removeEventListener("scroll", record);
      window.removeEventListener("popstate", popped);
    };
  }, []);
  useLayoutEffect(() => {
    scrolledHash.current = hash;
    const target = scrollPositions.current.get(hash) ?? 0;
    const restore = poppedHistory.current && target > 0;
    poppedHistory.current = false;
    if (!restore) return;
    // The page loads its records asynchronously; wait (up to 2 s) until it is tall enough.
    let attempts = 0;
    let timer: number | undefined;
    const attempt = () => {
      const room =
        document.documentElement.scrollHeight - window.innerHeight >= target;
      if (room || attempts >= 40) {
        window.scrollTo(0, target);
        return;
      }
      attempts += 1;
      timer = window.setTimeout(attempt, 50);
    };
    attempt();
    return () => {
      window.clearTimeout(timer);
    };
  }, [hash]);

  useEffect(() => {
    try {
      window.localStorage.setItem(panelPreferenceKey, String(storedCollapsed));
    } catch {
      // The panel still works when browser preference storage is unavailable.
    }
  }, [storedCollapsed]);

  useEffect(() => {
    const open = (event: globalThis.KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector("dialog[open]"))
        return;
      const command =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        event.key.toLowerCase() === "k";
      const slash =
        event.key === "/" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditable(event.target);
      if (!command && !slash) return;
      event.preventDefault();
      paletteReturn.current =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      setPaletteOpen(true);
    };
    document.addEventListener("keydown", open);
    return () => {
      document.removeEventListener("keydown", open);
    };
  }, []);

  function openPalette(trigger: HTMLElement | null) {
    paletteReturn.current = trigger;
    setPaletteOpen(true);
  }

  function openRecord(trigger: HTMLElement) {
    recordReturn.current = trigger;
    setSheet(null);
    setRecordOpen(true);
  }

  function follow(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (!plainClick(event)) return;
    event.preventDefault();
    setSheet(null);
    onNavigate(href);
  }

  /**
   * Today opens the Today page itself. Another workspace's tab opens its panel and, when the
   * current page belongs elsewhere, that workspace's home; a second click on an open panel
   * still collapses it.
   */
  function selectTab(id: WorkspaceId) {
    if (id === "today" && section !== "dashboard") {
      setCollapsed(false);
      onNavigate("#/dashboard");
      return;
    }
    if (id === panelId && !collapsed) {
      setCollapsed(true);
      return;
    }
    setPanelId(id);
    setCollapsed(false);
    if (id !== routeWorkspace.id && isWorkspaceHome(id)) onNavigate(`#/${id}`);
  }

  function tabKeys(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const keys: Record<string, number> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: workspaces.length - 1,
    };
    if (!(event.key in keys)) return;
    event.preventDefault();
    const next =
      workspaces[(keys[event.key] + workspaces.length) % workspaces.length];
    setPanelId(next.id);
    setCollapsed(false);
    tabs.current[next.id]?.focus();
  }

  const hasFieldCapture = useServerCapability("field-capture");
  const visibleCreateActions = hasFieldCapture
    ? createActions
    : createActions.filter(([, href]) => href !== "#/field-capture");

  const visiblePanel = filterWorkspaceForDemo(panel, demoReadOnly);
  const workspaceSavedViews = savedViews.filter(
    (view) => view.workspace === visiblePanel.id,
  );
  const accountLabel = demoReadOnly
    ? `${signedInAs} (read-only)`
    : t("workbenchShell.signedInAs", { signedInAs });
  // MOBILE-UX-001 phone bar: Today, Collection, Record, Activity and More (everything else).
  const barWorkspaces = workspaces.filter((workspace) =>
    phoneBarWorkspaces.includes(workspace.id),
  );
  const moreWorkspaces = workspaces
    .filter((workspace) => !phoneBarWorkspaces.includes(workspace.id))
    .map((workspace) => filterWorkspaceForDemo(workspace, demoReadOnly));
  const inMore = !phoneBarWorkspaces.includes(routeWorkspace.id);
  // Today and record pages have no section strip on a phone (their header says where you are).
  const noStrip = section === "dashboard" || recordPagePattern.test(hash);
  const canScan = isNativeShell() || !demoReadOnly;

  return (
    <div
      className={`application-shell wb-shell${collapsed ? " wb-shell--collapsed" : ""}${noStrip ? " wb-shell--no-strip" : ""}`}
    >
      <aside
        ref={sidebar}
        className="wb-sidebar"
        aria-label={t("workbenchShell.applicationSidebar")}
      >
        <div className="wb-rail" ref={rail}>
          <div className="wb-brand">
            <a
              href="#/dashboard"
              onClick={(event) => {
                follow(event, "#/dashboard");
              }}
            >
              <img
                className="wb-brand__mark"
                src="/icons/florabase-512.png"
                alt=""
                width={40}
                height={40}
              />
              <span className="wb-brand__name">Florabase</span>
            </a>
            <span className="wb-mobile-title" aria-hidden="true">
              {routeWorkspace.label}
            </span>
          </div>
          {!demoReadOnly && (
            <button
              type="button"
              className="wb-rail__record"
              aria-haspopup="dialog"
              onClick={(event) => {
                openRecord(event.currentTarget);
              }}
            >
              <Icon name="journal" shell />
              {t("workbenchShell.record")}
            </button>
          )}
          <div
            className="wb-rail__tabs"
            role="tablist"
            aria-label={t("workbenchShell.workspaces")}
            aria-orientation="vertical"
          >
            {workspaces.map((workspace, index) => {
              const selected = workspace.id === panel.id && !collapsed;
              const here = workspace.id === routeWorkspace.id;
              return (
                <button
                  key={workspace.id}
                  ref={(element) => {
                    tabs.current[workspace.id] = element;
                  }}
                  type="button"
                  role="tab"
                  id={`wb-tab-${workspace.id}`}
                  aria-selected={selected}
                  aria-controls="wb-panel"
                  tabIndex={workspace.id === panel.id ? 0 : -1}
                  className={`wb-tab${here ? " wb-tab--here" : ""}${workspace.id === "settings" ? " wb-tab--utility" : ""}`}
                  onClick={() => {
                    selectTab(workspace.id);
                  }}
                  onKeyDown={(event) => {
                    tabKeys(event, index);
                  }}
                >
                  <Icon name={workspace.icon} shell />
                  <span className="wb-tab__label">{workspace.label}</span>
                  {here && (
                    <span className="wb-visually-hidden">
                      {t("workbenchShell.currentLocation")}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {/* After the tabs in reading order; drawn just above Settings (workbench.css). */}
          <button
            type="button"
            ref={railSearch}
            className="wb-rail__search"
            aria-label={t("workbenchShell.searchAndCommands")}
            onClick={() => {
              openPalette(railSearch.current);
            }}
          >
            <Icon name="search" shell />
          </button>
          <div className="wb-mobilebar">
            <button
              type="button"
              ref={mobileSearch}
              className="wb-icon-button"
              aria-label={t("workbenchShell.searchAndCommands")}
              onClick={() => {
                openPalette(mobileSearch.current);
              }}
            >
              <Icon name="search" shell />
            </button>
            {canScan && (
              <button
                type="button"
                className="wb-icon-button"
                aria-label={t("workbenchShell.scanLabel")}
                onClick={(event) => {
                  // The Android app scans natively; the web scans in the Record sheet.
                  if (isNativeShell()) requestNativeScan();
                  else openRecord(event.currentTarget);
                }}
              >
                <Icon name="scan" shell />
              </button>
            )}
          </div>
        </div>

        <div
          className="wb-panel"
          id="wb-panel"
          role="tabpanel"
          aria-labelledby={`wb-tab-${panel.id}`}
        >
          <div className="wb-panel__tools">
            <button
              type="button"
              ref={searchTrigger}
              className="wb-search-trigger"
              aria-keyshortcuts="Control+K Meta+K /"
              onClick={() => {
                openPalette(searchTrigger.current);
              }}
            >
              <Icon name="search" />
              <span>{t("workbenchShell.search")}</span>
              <kbd aria-hidden="true">{shortcutLabel}</kbd>
            </button>
            {!demoReadOnly && (
              <OverflowMenu
                label={t("workbenchShell.new")}
                ariaLabel={t("workbenchShell.newRecord")}
                popoverClassName="wb-create-popover"
                triggerContent={<Icon name="add" />}
              >
                <nav
                  className="wb-create"
                  aria-label={t("workbenchShell.create")}
                >
                  {visibleCreateActions.map(([label, href, icon]) => (
                    <a
                      key={href}
                      href={href}
                      onClick={(event) => {
                        follow(event, href);
                      }}
                    >
                      <Icon name={icon} />
                      {label}
                    </a>
                  ))}
                </nav>
              </OverflowMenu>
            )}
          </div>
          <header className="wb-panel__header">
            <p className="wb-panel__eyebrow">
              {panel.id === routeWorkspace.id
                ? t("workbenchShell.youAreIn")
                : t("workbenchShell.workspace")}
            </p>
            <p className="wb-panel__title">{panel.label}</p>
            <p className="wb-panel__summary">{panel.summary}</p>
          </header>
          <nav
            ref={strip}
            className="wb-sections"
            aria-label={t("workbenchShell.primaryNavigation")}
          >
            <WorkspaceLinks
              workspace={visiblePanel}
              section={section}
              hash={hash}
              follow={follow}
              savedViews={savedViews}
              onRemoveView={demoReadOnly ? undefined : requestRemoval}
              onOpenMobileSavedViews={
                workspaceSavedViews.length > 0
                  ? () => {
                      setSheet("saved-views");
                    }
                  : undefined
              }
            />
          </nav>
          <LinkGroup
            label={t("workbenchShell.recent")}
            items={recent}
            follow={follow}
          />
          <footer className="wb-panel__footer">
            <p className="wb-account">{accountLabel}</p>
            <div className="wb-panel__footer-actions">
              <ThemeControl />
              <button
                type="button"
                className="button--quiet wb-collapse"
                onClick={() => {
                  setCollapsed(true);
                  window.setTimeout(() => tabs.current[panel.id]?.focus(), 0);
                }}
              >
                {t("workbenchShell.hidePanel")}
              </button>
            </div>
            {!demoReadOnly && (
              <button
                type="button"
                className="button--secondary wb-sign-out"
                disabled={signingOut || signOutDisabled}
                onClick={onSignOut}
              >
                {signingOut
                  ? t("workbenchShell.signingOut")
                  : t("workbenchShell.signOut")}
              </button>
            )}
          </footer>
        </div>
      </aside>

      {children}

      <nav
        ref={bottombar}
        aria-label={t("workbenchShell.mobilePrimaryNavigation")}
        className="wb-bottombar"
      >
        {barWorkspaces.map((workspace, index) => {
          const targetHref =
            workspace.id === "today" ? "#/dashboard" : `#/${workspace.id}`;
          return (
            <Fragment key={workspace.id}>
              {/* The centre slot: Record opens the Record sheet. */}
              {index === 2 && !demoReadOnly && (
                <button
                  type="button"
                  className="wb-bottombar__record"
                  aria-haspopup="dialog"
                  onClick={(event) => {
                    lightHaptic();
                    openRecord(event.currentTarget);
                  }}
                >
                  <Icon name="add" shell />
                  {t("workbenchShell.record")}
                  {outboxWaitingCount > 0 && (
                    <span className="wb-outbox-badge">
                      {outboxWaitingCount}
                    </span>
                  )}
                </button>
              )}
              <button
                type="button"
                aria-current={
                  workspace.id === routeWorkspace.id ? "page" : undefined
                }
                onClick={() => {
                  setSheet(null);
                  setPanelChoice(null);
                  onNavigate(targetHref);
                }}
              >
                <Icon name={workspace.icon} shell />
                {workspace.label}
              </button>
            </Fragment>
          );
        })}
        <button
          type="button"
          ref={moreTrigger}
          aria-current={inMore ? "page" : undefined}
          aria-haspopup="dialog"
          aria-expanded={sheet === "more"}
          onClick={() => {
            setSheet("more");
          }}
        >
          <Icon name="more" shell />
          {t("workbenchShell.more")}
        </button>
      </nav>

      {sheet === "saved-views" && workspaceSavedViews.length > 0 && (
        <TaskDialog
          title={t("workbenchShell.savedViews", { label: visiblePanel.label })}
          className="wb-sheet"
          onClose={() => {
            setSheet(null);
          }}
          dismissOnBackdrop
          dismissOnRouteChange
        >
          <div className="wb-sheet__header">
            <h2>
              {t("workbenchShell.savedViews", { label: visiblePanel.label })}
            </h2>
            <button
              type="button"
              className="button--secondary"
              onClick={() => {
                setSheet(null);
              }}
            >
              {t("workbenchShell.close")}
            </button>
          </div>
          <ul
            className="wb-sublinks wb-saved"
            aria-label={t("workbenchShell.savedViews", {
              label: visiblePanel.label,
            })}
          >
            {workspaceSavedViews.map((view) => (
              <li key={view.id} className="wb-saved__item">
                <a
                  href={view.href}
                  className="wb-sublink"
                  data-current={hash === view.href || undefined}
                  onClick={(event) => {
                    follow(event, view.href);
                  }}
                >
                  <Icon name="saved-views" />
                  <span className="wb-saved__name">{view.name}</span>
                </a>
                {!demoReadOnly && (
                  <button
                    type="button"
                    className="button--quiet wb-saved__remove"
                    aria-label={t("workbenchShell.removeSavedView", {
                      name: view.name,
                    })}
                    title={t("workbenchShell.removeSavedViewPlain")}
                    onClick={(event) => {
                      requestRemoval(view, event.currentTarget);
                    }}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </TaskDialog>
      )}

      {removal && (
        <SavedViewRemoval
          view={removal}
          returnFocusTo={removalTrigger}
          onRemoved={focusOwningSection}
          onClose={() => {
            setRemoval(null);
          }}
        />
      )}

      {sheet === "more" && (
        <BottomSheet
          title={t("workbenchShell.more")}
          className="wb-more"
          returnFocusTo={moreTrigger}
          onClose={() => {
            setSheet(null);
          }}
          dismissOnRouteChange
          footer={
            !demoReadOnly && (
              <button
                type="button"
                className="button--secondary wb-sign-out"
                disabled={signingOut || signOutDisabled}
                onClick={onSignOut}
              >
                {signingOut
                  ? t("workbenchShell.signingOut")
                  : t("workbenchShell.signOut")}
              </button>
            )
          }
        >
          <p className="wb-account">{accountLabel}</p>
          <div className="wb-more__quick">
            <section
              className="wb-more__tile"
              aria-label={t("workbenchShell.appearance")}
            >
              <ThemeControl />
            </section>
            {isNativeShell() && !demoReadOnly && (
              <a
                className="wb-more__tile"
                href="#/account"
                onClick={(event) => {
                  follow(event, "#/account");
                }}
              >
                <Icon name="calendar" />
                {t("workbenchShell.reminders")}
              </a>
            )}
          </div>
          {moreWorkspaces.map((workspace) => (
            <nav
              key={workspace.id}
              className="wb-more__group"
              aria-label={workspace.label}
            >
              <h3 className="wb-more__title">{workspace.label}</h3>
              <WorkspaceLinks
                workspace={workspace}
                section={section}
                hash={hash}
                follow={follow}
              />
            </nav>
          ))}
        </BottomSheet>
      )}

      {exitHint && (
        <p className="wb-exit-hint" role="status">
          {t("workbenchShell.pressBackAgainToExit")}
        </p>
      )}

      {isNativeShell() && (
        <Suspense fallback={null}>
          <NativeScanLayer hash={hash} onNavigate={onNavigate} />
          <NativeShareLayer onNavigate={onNavigate} />
        </Suspense>
      )}

      {recordOpen && (
        <RecordSheet
          hash={hash}
          follow={follow}
          onNavigate={onNavigate}
          returnFocusTo={recordReturn}
          onClose={() => {
            setRecordOpen(false);
          }}
        />
      )}

      {paletteOpen && (
        <CommandPalette
          hash={hash}
          onClose={() => {
            setPaletteOpen(false);
          }}
          onNavigate={onNavigate}
          returnFocusTo={paletteReturn}
          savedViews={savedViews}
        />
      )}
    </div>
  );
}
