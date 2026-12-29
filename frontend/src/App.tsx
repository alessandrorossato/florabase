import { readOnlyAddress } from "./shell/readOnlyAddress";
import { useServerReachable } from "./shell/useServerReachable";
import { resetOfflineCopies, useOfflineCopies } from "./cache/offlineCopies";
import { isOfflineReadablePage } from "./shell/offlinePages";
import { OfflineNotice, OfflineReading } from "./shell/OfflineReading";
import { useMaterialActionSaver } from "./offline-actions/useActions";
import { PullToRefresh } from "./shell/PullToRefresh";
import { usePageMotion } from "./shell/usePageMotion";
import { isNativeShell } from "./mobile/runtime";
import { mobileNativeCatalog } from "./i18n/catalogs/mobileNative";
import {
  isLeavingPage,
  PageKeyContext,
  registerShownPage,
  shownHash,
} from "./shell/shownPage";
import { useAnnounce } from "./components/announcer/context";
import { geographyRoute, type GeographyView } from "./geography/routes";
import {
  collectionPageParent,
  openCollectionPage,
} from "./components/recordNavigation";
import { RecordPresentationProvider } from "./components/RecordPresentationProvider";
import {
  Fragment,
  lazy,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from "react";

import {
  isPresentationRetainedState,
  isReauthenticationState,
} from "./auth/api";
import { AuthProvider } from "./auth/AuthProvider";
import {
  PasswordChangeContext,
  type RetainedOwnerIdentity,
  useAuth,
} from "./auth/context";
import { LoginForm } from "./auth/LoginForm";
import { canChangeServer, triggerChangeServer } from "./auth/transport";
import { ConfirmDialog } from "./components/ConfirmDialog";
import { FieldLabel } from "./components/FieldLabel";
import { TaskDialog } from "./components/TaskDialog";
import { useUnsavedChangesGuard } from "./components/useUnsavedChangesGuard";
import { WorkspaceBoundary } from "./components/WorkspaceBoundary";
import { loadWorkspaceChunk } from "./components/workspaceChunk";
import { FieldOutboxProvider } from "./field-capture/outbox/OutboxProvider";
import { OfflinePackKeeper } from "./offline-pack/OfflinePackKeeper";
import { useOptionalFieldOutbox } from "./field-capture/outbox/context";
import { fieldCaptureCatalog } from "./i18n/catalogs/fieldCapture";
import { WorkbenchShell } from "./shell/WorkbenchShell";
import { DeletedNotice } from "./components/DeletedNotice";
import { ServerErrorNotice } from "./shell/ServerErrorNotice";
import { OnlineEnrichmentPromptLayer } from "./enrichment-sources/OnlineEnrichmentPromptLayer";
import { FirstSignInTourTrigger } from "./shell/tour/FirstSignInTourTrigger";
import { WhatsNewLayer } from "./whats-new/WhatsNewLayer";
import type { Section } from "./shell/navigation";
import type { Connection } from "./shell/useConnectionState";
// Not lazy: a browser that lost its server could not fetch the page that explains it.
import { YouScreen } from "./settings/YouScreen";
import { isWorkspaceHome, workspaceHomes } from "./shell/navigation";
import { getT } from "./i18n";
import { shellCatalog } from "./i18n/catalogs/shell";
const t = getT(shellCatalog);
const tFieldCapture = getT(fieldCaptureCatalog);
const tNative = getT(mobileNativeCatalog);

const DemoExperience = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./shell/demo/DemoExperience");
    return { default: module.DemoExperience };
  }),
);

const HarvestScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./harvests/HarvestScreen");
    return { default: module.HarvestScreen };
  }),
);

const AncestryExplorer = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./lineage/AncestryExplorer");
    return { default: module.AncestryExplorer };
  }),
);

const MediaScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./media/MediaScreen");
    return { default: module.MediaScreen };
  }),
);

const TaxonomyScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./taxonomy/TaxonomyScreen");
    return { default: module.TaxonomyScreen };
  }),
);

const TaxonScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./taxonomy/TaxonScreen");
    return { default: module.TaxonScreen };
  }),
);

const TaxonomyLevelsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./taxonomy/TaxonomyLevelsScreen");
    return { default: module.TaxonomyLevelsScreen };
  }),
);

const ReferenceCatalogScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./reference-catalog/ReferenceCatalogScreen");
    return { default: module.ReferenceCatalogScreen };
  }),
);

const GeographyWorkspace = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./geography/GeographyWorkspace");
    return { default: module.GeographyWorkspace };
  }),
);

const BotanicalIdentityScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module =
      await import("./botanical-identities/BotanicalIdentityScreen");
    return { default: module.BotanicalIdentityScreen };
  }),
);

const DashboardScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./collection/DashboardScreen");
    return { default: module.DashboardScreen };
  }),
);
const WorkspaceHome = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./workspaces/WorkspaceHome");
    return { default: module.WorkspaceHome };
  }),
);

const ScheduleScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./schedule/ScheduleScreen");
    return { default: module.ScheduleScreen };
  }),
);

const RoutinesScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./schedule/RoutinesScreen");
    return { default: module.RoutinesScreen };
  }),
);

const JournalScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./history/JournalScreen");
    return { default: module.JournalScreen };
  }),
);

const ImportExportScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./import-export/ImportExportScreen");
    return { default: module.ImportExportScreen };
  }),
);

const LocationScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./locations/LocationScreen");
    return { default: module.LocationScreen };
  }),
);

const AccountScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/AccountScreen");
    return { default: module.AccountScreen };
  }),
);

const SettingsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/SettingsScreen");
    return { default: module.SettingsScreen };
  }),
);

const RecordingDefaultsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/RecordingDefaultsScreen");
    return { default: module.RecordingDefaultsScreen };
  }),
);

const LabelSettingsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/LabelSettingsScreen");
    return { default: module.LabelSettingsScreen };
  }),
);

const MediaSettingsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/MediaSettingsScreen");
    return { default: module.MediaSettingsScreen };
  }),
);

const HelpScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/HelpScreen");
    return { default: module.HelpScreen };
  }),
);

const DataSourcesScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/DataSourcesScreen");
    return { default: module.DataSourcesScreen };
  }),
);

const AboutScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/AboutScreen");
    return { default: module.AboutScreen };
  }),
);

const SettingsOverview = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./settings/SettingsOverview");
    return { default: module.SettingsOverview };
  }),
);

const PageNotFound = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./shell/PageNotFound");
    return { default: module.PageNotFound };
  }),
);

const RecordScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./record/RecordScreen");
    return { default: module.RecordScreen };
  }),
);

const DemoReadOnlyPage = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./shell/demo/DemoReadOnlyPage");
    return { default: module.DemoReadOnlyPage };
  }),
);

const FieldCaptureScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./field-capture/FieldCaptureScreen");
    return { default: module.FieldCaptureScreen };
  }),
);

const FieldCaptureDraftsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./field-capture/FieldCaptureDraftsScreen");
    return { default: module.FieldCaptureDraftsScreen };
  }),
);

const FieldOutboxScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./field-capture/FieldOutboxScreen");
    return { default: module.FieldOutboxScreen };
  }),
);

const LabelsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./labels/LabelsScreen");
    return { default: module.LabelsScreen };
  }),
);

const PlantScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./plants/PlantScreen");
    return { default: module.PlantScreen };
  }),
);

const LineageHome = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./lineage/LineageHome");
    return { default: module.LineageHome };
  }),
);

const IdentityLineage = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./lineage/IdentityLineage");
    return { default: module.IdentityLineage };
  }),
);

const SeedLotSowingWizard = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./propagation/SeedLotSowingWizard");
    return { default: module.SeedLotSowingWizard };
  }),
);

const SowingDescendantWizard = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./propagation/SowingDescendantWizard");
    return { default: module.SowingDescendantWizard };
  }),
);

const SeedLotScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./seed-lots/SeedLotScreen");
    return { default: module.SeedLotScreen };
  }),
);

const SowingScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./sowings/SowingScreen");
    return { default: module.SowingScreen };
  }),
);

const SupplierScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./suppliers/SupplierScreen");
    return { default: module.SupplierScreen };
  }),
);

const AcquisitionsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./acquisitions/AcquisitionsScreen");
    return { default: module.AcquisitionsScreen };
  }),
);
const OrderScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./orders/OrderScreen");
    return { default: module.OrderScreen };
  }),
);

const CuttingsScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./ui-pages/Cuttings/Cuttings");
    return { default: module.Cuttings };
  }),
);
const EnrichmentScreen = lazy(() =>
  loadWorkspaceChunk(async () => {
    const module = await import("./ui-pages/Enrichment/Enrichment");
    return { default: module.Enrichment };
  }),
);

interface Route {
  section: Section;
  geographyView?: GeographyView;
  recordId?: string;
  cuttingRoute?: string;
  recordKind?: "plant" | "group";
  recordTypeFilter?: "plant" | "group";
  tab?: string;
  action?: string;
  identityId?: string;
  orderId?: string;
  sourceType?: "plant" | "plant_group";
  sourceId?: string;
  seedLotId?: string;
  sowingId?: string;
  creationKind?: "plant" | "group";
  recordFlow?: string;
  fieldCaptureCamera?: boolean;
  fieldCaptureView?: "capture" | "drafts" | "outbox";
  fieldCaptureDraftId?: string;
  fieldCaptureOutboxId?: string;
  placeId?: string;
  labelKind?: string;
  labelRecord?: string;
  /** The former Settings QR address (#/settings?tab=general) opens Labels' QR dialog. */
  labelQr?: boolean;
  /** #/lineage/<kind>/<id>: Material ancestry, in Explore → Lineage (the cross-collection view). */
  ancestry?: {
    kind: AncestryKind;
    id: string;
  };
  /** #/lineage/identity/<id>: recorded lineage across one Botanical identity's records. */
  identityLineageId?: string;
}

type AncestryKind =
  | "seed_lot"
  | "sowing"
  | "plant"
  | "plant_group"
  | "vegetative_lot"
  | "propagation_attempt";

function currentRoute(): Route {
  const raw = window.location.hash.slice(1) || "/dashboard";
  const [pathname, query = ""] = raw.split("?", 2);
  const [first = "dashboard", id, detailId, subAction] = pathname
    .split("/")
    .filter(Boolean);
  const tab = new URLSearchParams(query).get("tab") ?? undefined;
  const params = new URLSearchParams(query);
  const type = params.get("type");
  const pathEdit =
    first === "cuttings" ? subAction === "edit" : detailId === "edit";
  const action = pathEdit ? "edit" : (params.get("action") ?? undefined);
  const identityId = params.get("identity") ?? undefined;
  const seedLotId = params.get("seedLot") ?? undefined;
  const sowingId = params.get("sowing") ?? undefined;
  const kind = params.get("kind");
  const placeId = params.get("place") ?? undefined;
  const context = {
    action,
    sourceType:
      params.get("sourceType") === "plant_group" ? "plant_group" : "plant",
    sourceId: params.get("source") ?? undefined,
    identityId,
    orderId: params.get("order") ?? undefined,
    seedLotId,
    sowingId,
    creationKind: kind === "plant" || kind === "group" ? kind : undefined,
  } as const;
  const ancestry =
    /^\/lineage\/(seed_lot|sowing|plant|plant_group|vegetative_lot|propagation_attempt)\/([^/]+)$/.exec(
      pathname,
    );
  if (ancestry) {
    const kind = ancestry[1] as AncestryKind;
    return {
      section: "lineage",
      ancestry: { kind, id: ancestry[2] },
    };
  }
  if (first === "lineage")
    return id === "identity" && detailId
      ? { section: "lineage", identityLineageId: detailId }
      : { section: "lineage" };
  if (first === "cuttings")
    return {
      section: "cuttings",
      cuttingRoute: id,
      recordId: detailId,
      tab,
      ...context,
    };
  const geographic = geographyRoute(window.location.hash);
  if (geographic)
    return {
      section: "geography",
      geographyView: geographic.view,
      recordId: geographic.siteId,
      placeId,
      ...context,
    };
  if (first === "plant-groups")
    return {
      section: "plants",
      recordId: id,
      recordKind: "group",
      tab,
      action: action === "edit" ? action : undefined,
    };
  if (first === "plants")
    return {
      section: "plants",
      recordId: id,
      recordKind: "plant",
      recordTypeFilter: type === "plant" || type === "group" ? type : undefined,
      tab,
      ...context,
    };
  if (first === "settings" && tab === "general") {
    // Compatible redirect: the QR address moved to Labels (M8 final). The intent travels in
    // the address, so a repeated parse (React development double-invocation) agrees.
    window.history.replaceState(null, "", "#/labels?qr=edit");
    return { section: "labels", labelQr: true, ...context };
  }
  // The Journal has two addresses, one per list: "#/events" and "#/history".
  if (first === "history") return { section: "events", ...context };
  const valid: Section[] = [
    "dashboard",
    ...workspaceHomes,
    "sourcing",
    "seeds",
    "sowings",
    "harvests",
    "events",
    "schedule",
    "routines",
    "taxonomy",
    "enrichment",
    "identities",
    "suppliers",
    "orders",
    "acquisitions",
    "locations",
    "geography",
    "import-export",
    "labels",
    "settings",
    "settings-overview",
    "media-settings",
    "label-settings",
    "recording-defaults",
    "help",
    "data-sources",
    "about",
    "account",
    "you",
    "media",
    "record",
    "quick-add",
    "field-capture",
    "reference-catalog",
  ];
  return {
    section: valid.includes(first as Section)
      ? (first as Section)
      : "not-found",
    recordId: id,
    tab,
    placeId,
    recordFlow:
      first === "record" ? (params.get("flow") ?? undefined) : undefined,
    labelKind: params.get("kind") ?? undefined,
    labelQr: first === "labels" && params.get("qr") === "edit",
    labelRecord: params.get("record") ?? undefined,
    fieldCaptureCamera:
      first === "field-capture" &&
      id !== "drafts" &&
      id !== "outbox" &&
      params.get("camera") === "1",
    fieldCaptureView:
      first === "field-capture" && id === "drafts"
        ? "drafts"
        : first === "field-capture" && id === "outbox"
          ? "outbox"
          : "capture",
    fieldCaptureDraftId:
      first === "field-capture" && id !== "drafts" && id !== "outbox"
        ? (params.get("draft") ?? undefined)
        : undefined,
    fieldCaptureOutboxId:
      first === "field-capture" && id !== "drafts" && id !== "outbox"
        ? (params.get("outbox") ?? undefined)
        : undefined,
    ...context,
  };
}

/** Routes with the same key are drawn by the same, already loaded, page component. */
function pageKey(route: Route): string {
  if (route.ancestry) return "lineage:ancestry";
  if (route.section === "lineage")
    return route.identityLineageId ? "lineage:identity" : "lineage";
  if (
    (route.section === "sowings" && route.action === "start") ||
    (route.section === "plants" && route.action === "from-sowing")
  )
    return `${route.section}:${route.action}`;
  if (route.section === "field-capture")
    return `field-capture:${route.fieldCaptureView ?? "capture"}`;
  if (route.section === "taxonomy") {
    if (route.recordId === "levels") return "taxonomy:levels";
    if (route.recordId) return "taxonomy:taxon";
    return "taxonomy";
  }
  return route.section;
}

function WorkspaceLoading() {
  return (
    <div className="workspace-route-loading" role="status">
      <span aria-hidden="true" className="workspace-route-loading__eyebrow" />
      <span aria-hidden="true" className="workspace-route-loading__title" />
      <h1 style={{ font: "var(--type-body)", margin: 0 }}>
        {t("app.loadingWorkspace")}
      </h1>
    </div>
  );
}

/** The public demo has no form to open: such an address becomes the page it belongs to. */
function showReadingAddress() {
  const reading = readOnlyAddress(window.location.hash);
  if (reading) window.history.replaceState(window.history.state, "", reading);
}

function ApplicationShell({
  appContentRef,
  onWorkspaceFocus,
}: {
  appContentRef: RefObject<HTMLElement | null>;
  onWorkspaceFocus: (target: HTMLElement) => void;
}) {
  const auth = useAuth();
  const state = auth.state;
  const passwordChange = useContext(PasswordChangeContext);
  const demoReadOnly =
    isPresentationRetainedState(state) &&
    !isReauthenticationState(state) &&
    state.session.demo_readonly;
  const [route, setRoute] = useState<Route>(() => {
    if (demoReadOnly) showReadingAddress();
    return currentRoute();
  });
  const [changingPage, startPageChange] = useTransition();
  /** The navigation marks the chosen section at once, also while its page is still loading. */
  const [addressSection, setAddressSection] = useState(route.section);
  const shownPageKey = useRef(pageKey(route));
  // Another page's code may still have to download: keep this page until that one can be drawn.
  // Within the same page the new route shows at once.
  const showRoute = useCallback((next: Route) => {
    setAddressSection(next.section);
    if (pageKey(next) === shownPageKey.current) setRoute(next);
    else
      startPageChange(() => {
        setRoute(next);
      });
  }, []);
  const routePageKey = pageKey(route);
  useLayoutEffect(() => {
    shownPageKey.current = routePageKey;
    return registerShownPage(routePageKey, () => pageKey(currentRoute()));
  }, [routePageKey]);
  // MOBILE-NATIVE-001: a refresh draws the page again, which reads everything on it again.
  const [refreshCount, setRefreshCount] = useState(0);
  // The route is the page on screen; its address is current from the moment it is drawn.
  const pageAddress = changingPage ? shownHash() : window.location.hash;
  usePageMotion(appContentRef, pageAddress || "#/dashboard");
  // Before the new page's own effects start reading (OFFLINE-READ-001).
  const pageRecord = `${routePageKey}:${route.recordId ?? ""}`;
  useLayoutEffect(() => {
    resetOfflineCopies();
  }, [pageRecord, refreshCount, state.status]);
  const announce = useAnnounce();
  useEffect(() => {
    if (!changingPage) return;
    const timer = window.setTimeout(() => {
      announce(t("app.loadingWorkspace"));
    }, 500);
    return () => {
      window.clearTimeout(timer);
    };
  }, [announce, changingPage]);
  /** The first sign-in tour comes before the online enrichment question (TOUR-001). */
  const [firstTourHolds, setFirstTourHolds] = useState(!demoReadOnly);
  const formChanged = useRef(false);
  const formDeparture = useRef<((proceed: () => void) => void) | null>(null);
  const unsavedGuard = useUnsavedChangesGuard({
    title: t("app.discardUnsavedFormChangesAnd"),
  });
  const clearFormChanged = useCallback(() => {
    formChanged.current = false;
  }, []);
  const registerFormDeparture = useCallback(
    (guard: (proceed: () => void) => void) => {
      formDeparture.current = guard;
      return () => {
        if (formDeparture.current === guard) formDeparture.current = null;
      };
    },
    [],
  );

  // A layout effect listens before every page's own listener, so none reads the form's address.
  useLayoutEffect(() => {
    if (!demoReadOnly) return;
    window.addEventListener("hashchange", showReadingAddress);
    window.addEventListener("popstate", showReadingAddress);
    return () => {
      window.removeEventListener("hashchange", showReadingAddress);
      window.removeEventListener("popstate", showReadingAddress);
    };
  }, [demoReadOnly]);

  useEffect(() => {
    const update = () => {
      showRoute(currentRoute());
    };
    window.addEventListener("hashchange", update);
    window.addEventListener("popstate", update);
    return () => {
      window.removeEventListener("hashchange", update);
      window.removeEventListener("popstate", update);
    };
  }, [showRoute]);

  useEffect(() => {
    formChanged.current = false;
  }, [
    route.section,
    route.recordId,
    route.action,
    route.creationKind,
    route.identityId,
  ]);

  function requestNavigation(target: string, onProceed: () => void) {
    if (target === window.location.hash) {
      onProceed();
      return;
    }
    leaveForm(onProceed);
  }

  /** Asks first when what was typed in the page's form would be lost. */
  function leaveForm(onProceed: () => void) {
    if (formDeparture.current) {
      formDeparture.current(onProceed);
      return;
    }
    const dirty =
      formChanged.current &&
      Boolean(document.querySelector(".app-content form:not([role='search'])"));
    unsavedGuard.confirm(dirty, onProceed);
  }

  /** Guarded in-app navigation to any existing hash route (shell, palette, menus). */
  function navigateTo(address: string, onProceed?: () => void) {
    const target = (demoReadOnly ? readOnlyAddress(address) : null) ?? address;
    if (target === window.location.hash && formDeparture.current) return;
    requestNavigation(target, () => {
      formChanged.current = false;
      // Creation and source tasks insert their parent page, exactly like content links,
      // so Back returns to the directory or source record wherever the task started.
      if (collectionPageParent(target)) {
        openCollectionPage(target);
        // Another page starts at the top when it is drawn (WorkbenchShell), not before.
        if (!isLeavingPage() && window.scrollY > 0) window.scrollTo(0, 0);
        onProceed?.();
        return;
      }
      const previous = route.section;
      if (window.location.hash === target)
        window.history.replaceState(null, "", target);
      else window.history.pushState(null, "", target);
      const next = currentRoute();
      showRoute(next);
      // Deliver same-section navigations to the already-mounted workspace without remounting it.
      if (next.section === previous) {
        window.dispatchEvent(
          new PopStateEvent("popstate", { state: { resetDirectory: true } }),
        );
      }
      if (!isLeavingPage() && window.scrollY > 0) window.scrollTo(0, 0);
      onProceed?.();
    });
  }

  const copies = useOfflineCopies();
  // No network event says that the server itself went away. Ask it again when a page falls back
  // to this device's copies, and when the owner opens the page that says "Connected".
  const server = useServerReachable(
    state.status !== "offline",
    route.section === "you"
      ? "you"
      : copies.oldest !== null || copies.missing
        ? "copies"
        : "",
  );
  const outbox = useOptionalFieldOutbox();
  const canQueueSowings = useMaterialActionSaver() !== null;
  const [confirmSignOutCount, setConfirmSignOutCount] = useState<number | null>(
    null,
  );

  if (!isPresentationRetainedState(state)) {
    return null;
  }
  const ownerIdentity = isReauthenticationState(state)
    ? state.retainedIdentity
    : state.session;
  const offlineMode = state.status === "offline";
  const signedInAs =
    ownerIdentity.display_name ??
    (ownerIdentity.login_name !== ""
      ? ownerIdentity.login_name
      : t("app.demoVisitor"));
  const offlineReading =
    offlineMode && isOfflineReadablePage(route, canQueueSowings);
  const offlineRouteAllowed =
    offlineReading ||
    // Reads nothing from the server, and holds what the owner needs while it is away.
    route.section === "you" ||
    (route.section === "field-capture" &&
      route.fieldCaptureView !== "drafts" &&
      !route.fieldCaptureDraftId);
  const refreshPage = () => {
    if (offlineMode) auth.retryRestoration();
    else {
      if (!server.reachable) server.check();
      // The page is drawn again from the start, so a form on it would lose what was typed.
      leaveForm(() => {
        formChanged.current = false;
        setRefreshCount((count) => count + 1);
      });
    }
  };

  const connection: Connection = {
    problem: offlineMode ? "limited" : server.reachable ? null : "server",
    checking: server.checking,
    onRetry: () => {
      if (offlineMode) auth.retryRestoration();
      else server.check();
    },
  };
  const signingOut = state.status === "logging-out";
  const signOutDisabled =
    Boolean(passwordChange?.pending) || demoReadOnly || offlineMode;
  const signOut = () => {
    if (demoReadOnly || offlineMode) return;
    const proceedSignOut = () => {
      const waiting = outbox?.waitingCount ?? 0;
      if (waiting > 0) {
        setConfirmSignOutCount(waiting);
        return;
      }
      void auth.logOut();
    };
    if (route.section === "account" && formDeparture.current) {
      formDeparture.current(proceedSignOut);
      return;
    }
    proceedSignOut();
  };

  return (
    <WorkbenchShell
      section={changingPage ? addressSection : route.section}
      hash={window.location.hash || "#/dashboard"}
      page={
        changingPage
          ? { section: route.section, hash: shownHash() || "#/dashboard" }
          : undefined
      }
      demoReadOnly={demoReadOnly}
      onNavigate={navigateTo}
      connection={connection}
    >
      {changingPage && <div className="wb-page-change" aria-hidden="true" />}
      <main
        ref={appContentRef}
        id="main-content"
        tabIndex={-1}
        aria-label={t("app.workspaceContent")}
        className="app-content"
        aria-busy={changingPage || undefined}
        inert={changingPage}
        onFocusCapture={(event) => {
          if (event.target instanceof HTMLElement) {
            onWorkspaceFocus(event.target);
          }
        }}
        onClick={(event) => {
          if (
            event.defaultPrevented ||
            event.button !== 0 ||
            event.metaKey ||
            event.ctrlKey ||
            event.shiftKey ||
            event.altKey ||
            !(event.target instanceof Element)
          )
            return;
          const link = event.target.closest<HTMLAnchorElement>("a[href]");
          if (
            !link ||
            link.target === "_blank" ||
            link.origin !== window.location.origin ||
            (!collectionPageParent(link.hash) && route.section !== "account")
          )
            return;
          event.preventDefault();
          if (route.section === "account" && !collectionPageParent(link.hash)) {
            navigateTo(link.hash);
            return;
          }
          if (link.hash === window.location.hash && formDeparture.current)
            return;
          const targetHash = link.hash;
          requestNavigation(targetHash, () => {
            formChanged.current = false;
            openCollectionPage(targetHash);
          });
        }}
        onChangeCapture={(event) => {
          if (
            event.target instanceof Element &&
            event.currentTarget.contains(event.target) &&
            event.target.closest("form:not([role='search'])")
          )
            formChanged.current = true;
        }}
        onClickCapture={(event) => {
          if (
            event.target instanceof Element &&
            event.currentTarget.contains(event.target) &&
            event.target.closest("form [role='option']")
          )
            formChanged.current = true;
        }}
      >
        {demoReadOnly && (
          <Suspense fallback={null}>
            <DemoExperience onNavigate={navigateTo} />
          </Suspense>
        )}
        <ServerErrorNotice />
        <DeletedNotice address={pageAddress} />
        {(offlineReading || !offlineMode) && (
          <OfflineNotice onRetry={refreshPage} />
        )}
        {isNativeShell() && <PullToRefresh onRefresh={refreshPage} />}
        {/* Outside the keyed parts: only then does a page change keep the previous page instead
            of falling back to the placeholder. */}
        <Suspense fallback={<WorkspaceLoading />}>
          <PageKeyContext value={routePageKey}>
            <OfflineReading active={offlineReading}>
              <RecordPresentationProvider
                key={`${route.section}:${String(refreshCount)}`}
                fetchIdentities={
                  (offlineReading || !offlineMode) &&
                  (route.section === "dashboard" ||
                    // Its pickers find material by common name.
                    route.section === "record" ||
                    route.section === "acquisitions" ||
                    route.section === "events" ||
                    route.section === "sowings" ||
                    route.section === "cuttings" ||
                    route.section === "harvests" ||
                    // Map photos and native-range results show identity covers.
                    route.section === "geography")
                }
              >
                <WorkspaceBoundary key={route.section}>
                  {offlineMode && !offlineRouteAllowed ? (
                    <section className="card" role="status">
                      <h2>{tNative("offlineUnavailable.title")}</h2>
                      <p>{tNative("offlineUnavailable.description")}</p>
                      <div className="actions">
                        <a
                          href="#/dashboard"
                          className="button-link button--primary"
                        >
                          {tNative("offlineUnavailable.openToday")}
                        </a>
                        <a
                          href="#/field-capture"
                          className="button-link button--secondary"
                        >
                          {tFieldCapture("fieldCaptureOutbox.backToCapture")}
                        </a>
                        <a
                          href="#/field-capture/outbox"
                          className="button-link button--secondary"
                        >
                          {outbox && outbox.waitingCount > 0
                            ? tFieldCapture("fieldCaptureOutbox.waitingCount", {
                                count: outbox.waitingCount,
                              })
                            : tFieldCapture("fieldCaptureOutbox.viewWaiting")}
                        </a>
                        <button
                          type="button"
                          className="button--secondary"
                          onClick={() => {
                            auth.retryRestoration();
                          }}
                        >
                          {tFieldCapture("fieldCaptureOutbox.retryConnection")}
                        </button>
                      </div>
                    </section>
                  ) : route.ancestry ? (
                    <AncestryExplorer
                      key={`${route.ancestry.kind}:${route.ancestry.id}`}
                      kind={route.ancestry.kind}
                      id={route.ancestry.id}
                    />
                  ) : route.section === "lineage" ? (
                    route.identityLineageId ? (
                      <IdentityLineage
                        key={route.identityLineageId}
                        identityId={route.identityLineageId}
                      />
                    ) : (
                      <LineageHome />
                    )
                  ) : route.section === "sowings" &&
                    route.action === "start" &&
                    route.seedLotId ? (
                    // Each seed-lot sowing wizard owns an independent multi-step form draft.
                    <SeedLotSowingWizard
                      key={route.seedLotId}
                      seedLotId={route.seedLotId}
                    />
                  ) : route.section === "plants" &&
                    route.action === "from-sowing" &&
                    route.sowingId &&
                    route.creationKind ? (
                    // Each descendant wizard owns an independent form draft per sowing and kind.
                    <SowingDescendantWizard
                      key={`${route.sowingId}:${route.creationKind}`}
                      sowingId={route.sowingId}
                      kind={route.creationKind}
                    />
                  ) : route.section === "dashboard" ? (
                    <DashboardScreen />
                  ) : isWorkspaceHome(route.section) ||
                    route.section === "sourcing" ? (
                    <WorkspaceHome
                      id={route.section}
                      noConnection={connection.problem !== null}
                    />
                  ) : route.section === "you" ? (
                    <YouScreen
                      signedInAs={signedInAs}
                      demoReadOnly={demoReadOnly}
                      signingOut={signingOut}
                      signOutDisabled={signOutDisabled}
                      onSignOut={signOut}
                      connection={connection}
                    />
                  ) : route.section === "harvests" ? (
                    <HarvestScreen
                      initialId={route.recordId}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      startCreating={route.action === "create"}
                      sourceType={route.sourceType}
                      sourceId={route.sourceId}
                    />
                  ) : route.section === "orders" ? (
                    <OrderScreen
                      initialId={route.recordId}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      startCreating={route.action === "create"}
                    />
                  ) : route.section === "acquisitions" ? (
                    <AcquisitionsScreen
                      key={route.recordId ?? "directory"}
                      initialId={route.recordId}
                    />
                  ) : route.section === "media" ? (
                    <MediaScreen
                      key={route.recordId ?? "directory"}
                      initialId={route.recordId}
                      initialEdit={
                        route.action === "edit" || route.tab === "edit"
                      }
                    />
                  ) : route.section === "seeds" ? (
                    <SeedLotScreen
                      initialId={route.recordId}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      initialIdentityId={route.identityId}
                      initialOrderId={route.orderId}
                      startCreating={route.action === "create"}
                    />
                  ) : route.section === "cuttings" ? (
                    <CuttingsScreen
                      key={`${route.cuttingRoute ?? ""}:${route.recordId ?? ""}`}
                      route={route.cuttingRoute}
                      id={route.recordId}
                      tab={route.tab}
                      action={route.action}
                      identityId={route.identityId}
                      sourceId={route.sourceId}
                      sourceType={route.sourceType}
                    />
                  ) : route.section === "sowings" ? (
                    <SowingScreen
                      initialId={route.recordId}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      startCreating={route.action === "create"}
                    />
                  ) : route.section === "plants" ? (
                    <PlantScreen
                      initialId={route.recordId}
                      initialKind={route.recordKind}
                      initialTypeFilter={route.recordTypeFilter}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      initialIdentityId={route.identityId}
                      startCreating={route.action === "create"}
                      initialExtractionId={
                        route.action === "extract" ? route.sourceId : undefined
                      }
                      initialCreationKind={route.creationKind}
                      registerFormDeparture={registerFormDeparture}
                    />
                  ) : route.section === "schedule" ? (
                    <ScheduleScreen />
                  ) : route.section === "routines" ? (
                    <RoutinesScreen />
                  ) : route.section === "events" ? (
                    <JournalScreen />
                  ) : route.section === "taxonomy" ? (
                    route.recordId === "levels" ? (
                      <TaxonomyLevelsScreen />
                    ) : route.recordId ? (
                      <TaxonScreen wfoId={route.recordId} />
                    ) : (
                      <TaxonomyScreen />
                    )
                  ) : route.section === "enrichment" ? (
                    <EnrichmentScreen />
                  ) : route.section === "reference-catalog" ? (
                    <ReferenceCatalogScreen />
                  ) : route.section === "identities" ? (
                    <BotanicalIdentityScreen
                      initialId={route.recordId}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      startCreating={route.action === "create"}
                    />
                  ) : route.section === "suppliers" ? (
                    <SupplierScreen
                      initialId={route.recordId}
                      initialTab={route.action === "edit" ? "edit" : route.tab}
                      startCreating={route.action === "create"}
                    />
                  ) : route.section === "import-export" ? (
                    <ImportExportScreen />
                  ) : route.section === "account" ? (
                    <AccountScreen
                      registerFormDeparture={registerFormDeparture}
                      clearFormChanged={clearFormChanged}
                    />
                  ) : route.section === "settings" ? (
                    <SettingsScreen />
                  ) : route.section === "settings-overview" ? (
                    <SettingsOverview />
                  ) : route.section === "not-found" ? (
                    <PageNotFound />
                  ) : route.section === "media-settings" ? (
                    <MediaSettingsScreen />
                  ) : route.section === "label-settings" ? (
                    <LabelSettingsScreen />
                  ) : route.section === "recording-defaults" ? (
                    <RecordingDefaultsScreen />
                  ) : route.section === "help" ? (
                    <HelpScreen />
                  ) : route.section === "data-sources" ? (
                    <DataSourcesScreen />
                  ) : route.section === "about" ? (
                    <AboutScreen />
                  ) : demoReadOnly &&
                    (route.section === "record" ||
                      route.section === "quick-add" ||
                      route.section === "field-capture") ? (
                    <DemoReadOnlyPage
                      page={
                        route.section === "field-capture"
                          ? "field-capture"
                          : "record"
                      }
                    />
                  ) : route.section === "record" ? (
                    <RecordScreen
                      key={route.recordFlow ?? "hub"}
                      initialFlow={route.recordFlow}
                      onNavigate={navigateTo}
                    />
                  ) : route.section === "quick-add" ? (
                    <RecordScreen
                      key="quick-add"
                      initialFlow="got-plant"
                      onNavigate={navigateTo}
                    />
                  ) : route.section === "field-capture" ? (
                    route.fieldCaptureView === "drafts" ? (
                      <FieldCaptureDraftsScreen />
                    ) : route.fieldCaptureView === "outbox" ? (
                      <FieldOutboxScreen />
                    ) : (
                      // Field capture initializes its local draft and camera prompt once per target.
                      <FieldCaptureScreen
                        key={`${route.fieldCaptureDraftId ?? ""}:${route.fieldCaptureOutboxId ?? ""}:${String(Boolean(route.fieldCaptureCamera))}`}
                        cameraPrompt={route.fieldCaptureCamera}
                        draftId={route.fieldCaptureDraftId}
                        outboxId={route.fieldCaptureOutboxId}
                      />
                    )
                  ) : route.section === "labels" ? (
                    <LabelsScreen
                      key={`${route.labelKind ?? ""}:${route.labelRecord ?? ""}`}
                      initialKind={route.labelKind}
                      initialId={route.labelRecord}
                      openQrDestination={route.labelQr}
                    />
                  ) : route.section === "locations" ? (
                    <LocationScreen
                      key={route.recordId ?? "directory"}
                      initialId={route.recordId}
                      initialEdit={
                        route.action === "edit" || route.tab === "edit"
                      }
                      startCreating={route.action === "create"}
                    />
                  ) : (
                    <GeographyWorkspace
                      view={route.geographyView ?? "overview"}
                      siteId={route.recordId}
                      placeId={route.placeId}
                      startCreating={route.action === "create"}
                    />
                  )}
                </WorkspaceBoundary>
              </RecordPresentationProvider>
            </OfflineReading>
          </PageKeyContext>
        </Suspense>
        {state.status === "logout-failed" && (
          <div className="notice notice--error" role="alert">
            <p>{state.message}</p>
            <div className="actions">
              <button
                type="button"
                onClick={() => {
                  void auth.logOut();
                }}
              >
                {t("app.retrySignOut")}
              </button>
              <button
                className="button--secondary"
                type="button"
                onClick={() => {
                  auth.cancelLogout();
                }}
              >
                {t("app.staySignedIn")}
              </button>
            </div>
          </div>
        )}
        {confirmSignOutCount !== null && (
          <ConfirmDialog
            title={tFieldCapture("fieldCaptureOutbox.signOutTitle")}
            description={tFieldCapture("fieldCaptureOutbox.signOutWarning", {
              count: confirmSignOutCount,
            })}
            confirmLabel={tFieldCapture("fieldCaptureOutbox.signOutConfirm")}
            onConfirm={() => {
              setConfirmSignOutCount(null);
              void auth.logOut();
            }}
            onClose={() => {
              setConfirmSignOutCount(null);
            }}
          />
        )}
        {unsavedGuard.dialog}
        <OnlineEnrichmentPromptLayer
          deferred={isReauthenticationState(state) || firstTourHolds}
        />
        <WhatsNewLayer
          demoReadOnly={demoReadOnly}
          deferred={isReauthenticationState(state)}
        />
        {!demoReadOnly && (
          <FirstSignInTourTrigger
            isOnToday={route.section === "dashboard"}
            deferred={
              isReauthenticationState(state) ||
              unsavedGuard.isOpen ||
              confirmSignOutCount !== null
            }
            onNavigate={navigateTo}
            onHoldChange={setFirstTourHolds}
          />
        )}
      </main>
    </WorkbenchShell>
  );
}

function ReauthenticationDialog({
  retainedIdentity,
  submitting,
  message,
  returnFocusTo,
  fallbackFocusTo,
}: {
  retainedIdentity: RetainedOwnerIdentity;
  submitting: boolean;
  message?: string;
  returnFocusTo: RefObject<HTMLElement | null>;
  fallbackFocusTo: RefObject<HTMLElement | null>;
}) {
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const submittedOnce = useRef(false);
  const errorRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const fallbackEl = fallbackFocusTo.current;
    const returnTarget = returnFocusTo.current;
    const shell =
      fallbackEl?.closest<HTMLElement>(".application-shell") ?? null;
    if (!shell) return;
    shell.hidden = true;
    shell.inert = true;
    shell.setAttribute("inert", "");
    shell.setAttribute("aria-hidden", "true");
    return () => {
      shell.hidden = false;
      shell.inert = false;
      shell.removeAttribute("inert");
      shell.removeAttribute("aria-hidden");
      if (fallbackEl && !returnTarget?.isConnected && fallbackEl.tabIndex < 0) {
        fallbackEl.tabIndex = -1;
      }
    };
  }, [fallbackFocusTo, returnFocusTo]);

  useEffect(() => {
    if (message && submittedOnce.current) errorRef.current?.focus();
  }, [message]);

  async function submit(event: SyntheticEvent<HTMLFormElement, SubmitEvent>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const loginNameValue = form.get("login_name");
    const loginName = typeof loginNameValue === "string" ? loginNameValue : "";
    const submittedPassword = password;
    submittedOnce.current = true;
    setPassword("");
    await auth.reauthenticate?.({
      login_name: loginName,
      password: submittedPassword,
    });
  }

  return (
    <TaskDialog
      id="reauth-dialog"
      title={t("app.sessionExpiredSignInAgain")}
      onClose={() => {
        // Explicit reauthentication or discard is required; Escape must not dismiss or discard.
      }}
      dismissOnBackdrop={false}
      returnFocusTo={returnFocusTo}
      fallbackFocusTo={fallbackFocusTo}
      modal
    >
      <div className="dialog-body">
        <p className="eyebrow">{t("app.reauthenticationRequired")}</p>
        <h3>{t("app.sessionExpiredSignInAgain")}</h3>
        <p className="intro">
          {t.rich("app.signedInPreviouslyAsYour", {
            value: retainedIdentity.display_name ?? retainedIdentity.login_name,
            strong: (chunks) => <strong>{chunks}</strong>,
          })}
        </p>
        <form
          key={retainedIdentity.user_id}
          aria-busy={submitting}
          onSubmit={(event) => {
            void submit(event);
          }}
        >
          <div className="field">
            <FieldLabel required htmlFor="reauth-login-name">
              {t("app.loginName")}
            </FieldLabel>
            <input
              id="reauth-login-name"
              name="login_name"
              defaultValue={retainedIdentity.login_name}
              autoComplete="username"
              required
              disabled={submitting}
            />
          </div>
          <div className="field">
            <FieldLabel required htmlFor="reauth-password">
              {t("app.password")}
            </FieldLabel>
            <input
              id="reauth-password"
              name="password"
              type="password"
              autoComplete="current-password"
              required
              disabled={submitting}
              value={password}
              onChange={(event) => {
                setPassword(event.currentTarget.value);
              }}
            />
          </div>
          {message && (
            <p
              className="notice notice--error"
              role="alert"
              ref={errorRef}
              tabIndex={-1}
            >
              {message}
            </p>
          )}
          <div className="actions">
            <button type="submit" disabled={submitting}>
              {submitting ? t("app.signingIn") : t("app.signIn")}
            </button>
            <button
              type="button"
              className="button--secondary"
              disabled={submitting}
              onClick={() => {
                void auth.discardRetainedSession?.();
              }}
            >
              {t("app.discardUnsavedChangesAndSign")}
            </button>
          </div>
        </form>
      </div>
    </TaskDialog>
  );
}

function AuthenticatedApplication() {
  const auth = useAuth();
  const state = auth.state;
  const lastWorkspaceFocus = useRef<HTMLElement | null>(null);
  const workspaceFallbackFocus = useRef<HTMLElement | null>(null);
  const reauthRequired = isReauthenticationState(state);
  const recordWorkspaceFocus = useCallback(
    (target: HTMLElement) => {
      if (!reauthRequired && !target.closest("#reauth-dialog")) {
        lastWorkspaceFocus.current = target;
      }
    },
    [reauthRequired],
  );

  if (state.status === "restoring") {
    return (
      <main aria-labelledby="page-title" className="card">
        <p className="eyebrow">{t("app.selfHostedBotanicalRecords")}</p>
        <h1 id="page-title">Florabase</h1>
        <p aria-live="polite" className="notice">
          {t("app.restoringYourSession")}
        </p>
      </main>
    );
  }

  if (state.status === "recovery-failed") {
    return (
      <main aria-labelledby="page-title" className="card">
        <p className="eyebrow">{t("app.selfHostedBotanicalRecords")}</p>
        <h1 id="page-title">Florabase</h1>
        <div className="notice notice--error" role="alert">
          <p>{state.message}</p>
          <div className="actions">
            <button
              type="button"
              onClick={() => {
                auth.retryRestoration();
              }}
            >
              {t("app.retrySessionRestoration")}
            </button>
            {canChangeServer() && (
              <button
                type="button"
                className="button--secondary"
                onClick={() => {
                  triggerChangeServer();
                }}
              >
                {t("app.changeServer")}
              </button>
            )}
          </div>
        </div>
      </main>
    );
  }

  if (
    (state.status === "unauthenticated" ||
      state.status === "submitting-login") &&
    !reauthRequired
  ) {
    return (
      <main aria-labelledby="page-title" className="card">
        <p className="eyebrow">{t("app.selfHostedBotanicalRecords")}</p>
        <h1 id="page-title">Florabase</h1>
        <p className="intro">{t("app.signInWithTheLocal")}</p>
        <LoginForm />
      </main>
    );
  }

  return (
    <>
      <Fragment key={auth.workspaceKey ?? 0}>
        <ApplicationShell
          appContentRef={workspaceFallbackFocus}
          onWorkspaceFocus={recordWorkspaceFocus}
        />
      </Fragment>
      {isReauthenticationState(state) && (
        <ReauthenticationDialog
          retainedIdentity={state.retainedIdentity}
          submitting={state.status === "submitting-login"}
          message={
            state.status === "unauthenticated" ? state.message : undefined
          }
          returnFocusTo={lastWorkspaceFocus}
          fallbackFocusTo={workspaceFallbackFocus}
        />
      )}
    </>
  );
}

export function App({
  nativeChildren,
}: {
  nativeChildren?: ReactNode;
} = {}) {
  // The one <main> is the page content inside the shell, or the sign-in card (SHELL-A11Y-001).
  return (
    <div className="app-root">
      <AuthProvider>
        <FieldOutboxProvider>
          <AuthenticatedApplication />
          {isNativeShell() && <OfflinePackKeeper />}
          {nativeChildren}
        </FieldOutboxProvider>
      </AuthProvider>
    </div>
  );
}
