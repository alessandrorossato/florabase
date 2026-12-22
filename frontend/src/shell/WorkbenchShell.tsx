import { ConnectionStatus, type Connection } from "./ConnectionStatus";
import { isLeavingPage } from "./shownPage";
import {
  Fragment,
  lazy,
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";

import { useAppearance } from "../appearance/theme";
import { BottomSheet } from "../components/BottomSheet";
import { Icon } from "../components/Icon";
import { isFreshDirectoryNavigation } from "../components/recordNavigation";
import { TaskDialog } from "../components/TaskDialog";
import { ThemeControl } from "../components/ThemeControl";
import { CommandPalette } from "./CommandPalette";
import { installBackButton } from "../mobile/backButton";
import { lightHaptic } from "../mobile/haptics";
import { isNativeShell } from "../mobile/runtime";
import { requestNativeScan } from "../mobile/scanRequest";
import { syncSystemBars } from "../mobile/systemBars";
import { SavedViewRemoval } from "./SavedViewRemoval";
import {
  currentLink,
  destinationOfHash,
  isRecordSection,
  phoneBarWorkspaces,
  sectionOfHash,
  workspaceHref,
  workspaceOf,
  workspaces,
  visibleWorkspace,
  type Destination,
  type Section,
  type Workspace,
  type WorkspaceId,
} from "./navigation";
import { useSavedViewLinks, type SavedViewLink } from "./useSavedViewLinks";
import { pageOfHash, usePageTitle } from "./usePageTitle";
import { getT } from "../i18n";
import { shellCatalog } from "../i18n/catalogs/shell";
import { shellA11yCatalog } from "../i18n/catalogs/shellA11y";
const t = getT(shellCatalog);
const tA11y = getT(shellA11yCatalog);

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
// width (M8 R1), and Today has no section list to show (TODAY-PANEL-001). Neither changes the
// stored preference.
const recordPagePattern =
  /^#\/(seeds|sowings|plants|plant-groups|harvests|suppliers|orders|locations|identities)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:[?/]|$)/i;

const isPlaced = (section: Section) =>
  !isRecordSection(section) && section !== "not-found";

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
      target.getAttribute("contenteditable") === "true" ||
      target.getAttribute("contenteditable") === "" ||
      Boolean(
        target.closest("[contenteditable='true'], [contenteditable='']"),
      ) ||
      ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

const shortcutLabel =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad/.test(navigator.userAgent)
    ? "⌘K"
    : t("workbenchShell.ctrlK");

const savedViewLimit = 5;

/** The sections of one workspace, with sub-destinations, as lists of links: one per group. */
function WorkspaceLinks({
  workspace,
  section,
  hash,
  follow,
  savedViews = [],
  onRemoveView,
  onOpenMobileSavedViews,
  sheet = false,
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
  /** The More sheet: one flat list, where the Settings overview reads "All settings". */
  sheet?: boolean;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const groups = sheet ? [] : (workspace.groups ?? []);
  const grouped = new Set(groups.flatMap((group) => group.destinations));
  const link = (item: Destination) => {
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
          <span>
            {sheet && item.section === "settings-overview"
              ? t("workbenchShell.allSettings")
              : item.label}
          </span>
        </a>
        {item.children && (
          <ul className="wb-sublinks">
            {item.children.map((child) => (
              <li key={child.href}>
                <a
                  href={child.href}
                  className="wb-sublink"
                  aria-current={current.child === child ? "page" : undefined}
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
                  title={view.name}
                  aria-label={view.name}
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
                        length: views.length,
                      })}
                </button>
              </li>
            )}
          </ul>
        )}
      </li>
    );
  };
  return (
    <>
      <ul className="wb-links">
        {workspace.destinations.filter((item) => !grouped.has(item)).map(link)}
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
      {groups.map((group) => (
        <div key={group.id} className="wb-link-group">
          <p className="wb-group__title" aria-hidden="true">
            {group.label}
          </p>
          <ul className="wb-links" aria-label={group.label}>
            {group.destinations.map(link)}
          </ul>
        </div>
      ))}
    </>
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
 * Florabase Next Workbench shell. A rail of workspaces (navigation links: each opens its
 * workspace's page) and a context panel with global tools, the current workspace's sections
 * and the account. Below 48rem the rail becomes a header with a section strip plus a bottom
 * bar of workspaces. Routes, history and the page content are owned by App.
 */
export function WorkbenchShell({
  section,
  hash,
  page = { section, hash },
  signedInAs,
  signingOut,
  signOutDisabled = false,
  demoReadOnly = false,
  onSignOut,
  onNavigate,
  connection,
  children,
}: {
  section: Section;
  hash: string;
  /** The page still on screen while the one in the address loads (ASYNC-STATE-001). */
  page?: { section: Section; hash: string };
  signedInAs: string;
  signingOut: boolean;
  signOutDisabled?: boolean;
  demoReadOnly?: boolean;
  onSignOut: () => void;
  onNavigate: (href: string) => void;
  connection?: Connection;
  children: ReactNode;
}) {
  const routeWorkspace = workspaceOf(section);
  const [storedCollapsed, setCollapsed] = useState(readCollapsed);
  const collapsed =
    storedCollapsed ||
    page.section === "dashboard" ||
    recordPagePattern.test(page.hash);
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
  const [sheet, setSheet] = useState<"more" | "saved-views" | null>(null);
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const railSearch = useRef<HTMLButtonElement>(null);
  const mobileSearch = useRef<HTMLButtonElement>(null);
  const paletteReturn = useRef<HTMLElement | null>(null);
  const railLinks = useRef<Record<string, HTMLAnchorElement | null>>({});
  const shell = useRef<HTMLDivElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLElement>(null);
  const bottombar = useRef<HTMLElement>(null);
  const panel = routeWorkspace;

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
  }, [hash]);

  const pageHash = page.hash;
  // MOBILE-UX-001 scroll restoration: Back returns to where the page was left. Positions are
  // kept for this session only; forward navigation still starts at the top (App).
  const scrollPositions = useRef(new Map<string, number>());
  const scrolledHash = useRef(pageHash);
  const poppedHistory = useRef(false);
  useEffect(() => {
    const record = () => {
      // A page that is only waiting to be replaced keeps the position it was left at.
      if (isLeavingPage()) return;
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
    const previous = scrolledHash.current;
    scrolledHash.current = pageHash;
    const target = scrollPositions.current.get(pageHash) ?? 0;
    const restore = poppedHistory.current && target > 0;
    poppedHistory.current = false;
    if (!restore) {
      // The previous page stays until this one is drawn, so its position has to be reset here.
      // An activity's address opens a dialog over the Schedule: the list behind it stays put.
      if (
        window.scrollY > 0 &&
        pageOfHash(previous) !== pageOfHash(pageHash) &&
        !(
          previous.startsWith("#/schedule") && pageHash.startsWith("#/schedule")
        )
      )
        window.scrollTo(0, 0);
      return;
    }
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
  }, [pageHash]);

  useEffect(() => {
    try {
      window.localStorage.setItem(panelPreferenceKey, String(storedCollapsed));
    } catch {
      // The panel still works when browser preference storage is unavailable.
    }
  }, [storedCollapsed]);

  useEffect(() => {
    const open = (event: globalThis.KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        document.querySelector("dialog[open], [aria-modal='true']")
      )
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
      const recordKey =
        !demoReadOnly &&
        !paletteOpen &&
        sheet === null &&
        event.key.toLowerCase() === "n" &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !isEditable(event.target);
      if (recordKey) {
        event.preventDefault();
        onNavigate("#/record");
        return;
      }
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
  }, [demoReadOnly, onNavigate, paletteOpen, sheet]);

  function openPalette(trigger: HTMLElement | null) {
    paletteReturn.current = trigger;
    setPaletteOpen(true);
  }

  function openRecord() {
    setSheet(null);
    onNavigate("#/record");
  }

  function follow(event: MouseEvent<HTMLAnchorElement>, href: string) {
    if (!plainClick(event)) return;
    event.preventDefault();
    setSheet(null);
    onNavigate(href);
  }

  const isRecordRoute = isRecordSection(section);
  // Record pages and unknown addresses belong to no workspace: no rail item is current.
  const placed = isPlaced(section);
  const pageTitle = usePageTitle(
    shell,
    pageHash,
    isPlaced(page.section) ? workspaceOf(page.section).label : null,
  );
  /** "page" on the workspace's own page, "true" on one of its other pages (UX-01). */
  const currentOf = (id: WorkspaceId) =>
    !placed || id !== routeWorkspace.id
      ? undefined
      : pageOfHash(hash) === workspaceHref(id)
        ? ("page" as const)
        : true;
  const visiblePanel = visibleWorkspace(panel, demoReadOnly);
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
    .map((workspace) => visibleWorkspace(workspace, demoReadOnly));
  const inMore = placed && !phoneBarWorkspaces.includes(routeWorkspace.id);
  // Today, Record, and detail pages have no section strip on a phone (their header says where you are).
  const noStrip =
    page.section === "dashboard" ||
    !isPlaced(page.section) ||
    recordPagePattern.test(pageHash);
  const canScan = isNativeShell() || !demoReadOnly;

  return (
    <div
      ref={shell}
      className={`application-shell wb-shell${collapsed ? " wb-shell--collapsed" : ""}${noStrip ? " wb-shell--no-strip" : ""}`}
    >
      {/* UX-42: the first focusable element; hash routing needs a focus move, not a jump. */}
      <a
        className="wb-skip-link"
        href="#main-content"
        onClick={(event) => {
          event.preventDefault();
          document.getElementById("main-content")?.focus();
        }}
      >
        {tA11y("skipLink.skipToContent")}
      </a>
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
            {/* F-08: the page or record title; the page's own h1 is what assistive tech reads. */}
            <span className="wb-mobile-title" aria-hidden="true">
              {pageTitle ??
                (isRecordSection(page.section)
                  ? t("workbenchShell.record")
                  : workspaceOf(page.section).label)}
            </span>
          </div>
          {!demoReadOnly && (
            <button
              type="button"
              className="wb-rail__record"
              aria-current={isRecordRoute ? "page" : undefined}
              aria-keyshortcuts="N"
              onClick={() => {
                openRecord();
              }}
            >
              <Icon name="add" shell />
              {t("workbenchShell.record")}
            </button>
          )}
          <nav
            className="wb-rail__tabs"
            aria-label={t("workbenchShell.workspaces")}
          >
            {workspaces.map((workspace) => {
              const href = workspaceHref(workspace.id);
              const current = currentOf(workspace.id);
              return (
                <a
                  key={workspace.id}
                  ref={(element) => {
                    railLinks.current[workspace.id] = element;
                  }}
                  href={href}
                  aria-current={current}
                  className={`wb-tab${current ? " wb-tab--here" : ""}${workspace.id === "settings" ? " wb-tab--utility" : ""}`}
                  onClick={(event) => {
                    if (!plainClick(event)) return;
                    // Today never shows the panel, so it leaves the preference alone.
                    if (workspace.id !== "today") setCollapsed(false);
                    follow(event, href);
                  }}
                >
                  <Icon name={workspace.icon} shell />
                  <span className="wb-tab__label">{workspace.label}</span>
                </a>
              );
            })}
          </nav>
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
          {connection && (
            <ConnectionStatus connection={connection} follow={follow} />
          )}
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
                onClick={() => {
                  // The Android app scans natively; the web opens the label-scan flow in #/record.
                  if (isNativeShell()) requestNativeScan();
                  else {
                    setSheet(null);
                    onNavigate("#/record?flow=scan-label");
                  }
                }}
              >
                <Icon name="scan" shell />
              </button>
            )}
          </div>
        </div>

        <div className="wb-panel" id="wb-panel">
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
          </div>
          <header className="wb-panel__header">
            <p className="wb-panel__eyebrow">{t("workbenchShell.youAreIn")}</p>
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
                  window.setTimeout(
                    () => railLinks.current[panel.id]?.focus(),
                    0,
                  );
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
          const targetHref = workspaceHref(workspace.id);
          return (
            <Fragment key={workspace.id}>
              {/* The centre slot: Record opens #/record. */}
              {index === 2 && !demoReadOnly && (
                <button
                  type="button"
                  className="wb-bottombar__record"
                  aria-current={isRecordRoute ? "page" : undefined}
                  onClick={() => {
                    lightHaptic();
                    openRecord();
                  }}
                >
                  <Icon name="add" shell />
                  {t("workbenchShell.record")}
                </button>
              )}
              <a
                href={targetHref}
                aria-current={currentOf(workspace.id)}
                onClick={(event) => {
                  follow(event, targetHref);
                }}
              >
                <Icon name={workspace.icon} shell />
                {workspace.label}
              </a>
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
                  title={view.name}
                  aria-label={view.name}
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
                sheet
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
