import { PageFrame } from "../components/PageFrame";
import { useEffect, useId, useState } from "react";

import { ApiError, isExpectedAuthCancellation } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  cachedDashboard,
  getDashboard,
  rememberDashboard,
  type DashboardResponse,
} from "../collection/api";
import { cachedWorkspaceExtras, rememberWorkspaceExtras } from "./extrasCache";
import { Icon } from "../components/Icon";

import { localDay } from "../schedule/state";
import {
  demoHiddenSettingsSections,
  workspaces,
  type Destination,
  type Section,
  type WorkspaceHomeId,
} from "../shell/navigation";
import { sectionDescriptions } from "../shell/sectionDescriptions";
import { getNativeOverview } from "../native-ranges/api";
import { getCollectionProvenanceMap } from "../provenance-map/api";
import { listSuppliers } from "../suppliers/api";
import { listOrders } from "../orders/api";
import { glanceKpis, type GlanceExtras } from "./glance";
import "./workspace-home.css";
import { getT } from "../i18n";
import { workspacesCatalog } from "../i18n/catalogs/workspaces";
const t = getT(workspacesCatalog);

type Counts =
  | { status: "loading" }
  | { status: "ready"; day: string; value: DashboardResponse }
  | { status: "error" };

interface TileLink {
  label: string;
  href: string;
}

/** What a sub-section tile says. Counts come only from already-fetched workspace reads; none is inferred. */
interface Tile {
  count?: (value: DashboardResponse) => { value: number; unit: string };
  extraCount?: (extras: GlanceExtras) => { value: number; unit: string } | null;
  detail?: (value: DashboardResponse) => string | null;
  links?: TileLink[];
  action?: TileLink;
}

const tiles: Partial<Record<Section, Tile>> = {
  seeds: {
    count: (value) => ({
      value: value.counts.active_seed_lots,
      unit: t("workspaceHome.unitActiveSeedLots", {
        count: value.counts.active_seed_lots,
      }),
    }),
    detail: (value) =>
      value.overview.purchase_packets_without_order
        ? t("workspaceHome.withoutAnOrderLink", {
            t: t("workspaceHome.purchasedLots", {
              count: value.overview.purchase_packets_without_order,
            }),
          })
        : null,
    action: {
      label: t("workspaceHome.newSeedLot"),
      href: "#/seeds?action=create",
    },
  },
  sowings: {
    count: (value) => ({
      value: value.counts.active_sowings,
      unit: t("workspaceHome.unitActiveSowings", {
        count: value.counts.active_sowings,
      }),
    }),
    detail: (value) =>
      value.overview.sowings_unknown_germination
        ? t("workspaceHome.withoutAGerminationCount", {
            plural: t("workspaceHome.sowings", {
              count: value.overview.sowings_unknown_germination,
            }),
          })
        : null,
    action: {
      label: t("workspaceHome.newSowing"),
      href: "#/sowings?action=create",
    },
  },
  cuttings: {},
  plants: {
    count: (value) => ({
      value: value.counts.active_plants,
      unit: t("workspaceHome.unitActivePlants", {
        count: value.counts.active_plants,
      }),
    }),
    detail: (value) =>
      t("workspaceHome.countPlantGroupsCount", {
        count: value.counts.active_plant_groups,
      }),
    links: [
      { label: t("workspaceHome.plantGroups"), href: "#/plants?type=group" },
    ],
    action: {
      label: t("workspaceHome.newPlant"),
      href: "#/plants?action=create&kind=plant",
    },
  },
  harvests: {
    links: [
      {
        label: t("workspaceHome.storedMaterial"),
        href: "#/harvests?tab=stored-material",
      },
    ],
    action: {
      label: t("workspaceHome.recordHarvest"),
      href: "#/harvests?action=create",
    },
  },
  locations: {
    action: {
      label: t("workspaceHome.newLocation"),
      href: "#/locations?action=create",
    },
  },
  events: {
    count: (value) => ({
      value: value.counts.events,
      unit: t("workspaceHome.unitRecordedEntries", {
        count: value.counts.events,
      }),
    }),
  },
  history: {},
  schedule: {
    count: (value) => ({
      value: value.overview.due_today,
      unit: t("workspaceHome.unitDueToday"),
    }),
    detail: (value) =>
      t("workspaceHome.overdueInTheNext7", {
        overdue: String(value.overview.overdue),
        next_seven_days: String(value.overview.next_seven_days),
      }),
    links: [
      { label: t("workspaceHome.calendar"), href: "#/schedule?view=calendar" },
    ],
    action: {
      label: t("workspaceHome.planWork"),
      href: "#/schedule?action=create",
    },
  },
  identities: {
    count: (value) => ({
      value: value.overview.current_identities,
      unit: t("workspaceHome.unitInCurrentMaterial"),
    }),
    detail: (value) =>
      t("workspaceHome.withAConfirmedWfoLink", {
        identities_with_wfo: String(value.overview.identities_with_wfo),
      }),
    action: {
      label: t("workspaceHome.newBotanicalIdentity"),
      href: "#/identities?action=create",
    },
  },
  taxonomy: {},
  enrichment: {},
  lineage: {},
  media: {},
  geography: {
    extraCount: (extras) =>
      extras.origins && extras.origins.total_provenance_sites > 0
        ? {
            value: extras.origins.total_provenance_sites,
            unit: t("workspaceHome.unitOriginSites", {
              count: extras.origins.total_provenance_sites,
            }),
          }
        : null,
    links: [
      { label: t("workspaceHome.collectionOrigins"), href: "#/map" },
      {
        label: t("workspaceHome.speciesDistribution"),
        href: "#/species-distribution",
      },
      { label: t("workspaceHome.nativeRanges"), href: "#/native-ranges" },
    ],
  },
  suppliers: {
    extraCount: (extras) =>
      extras.suppliers === undefined
        ? null
        : {
            value: extras.suppliers,
            unit: t("workspaceHome.unitSuppliers", { count: extras.suppliers }),
          },
    action: {
      label: t("workspaceHome.newSupplier"),
      href: "#/suppliers?action=create",
    },
  },
  orders: {
    extraCount: (extras) =>
      extras.orders === undefined
        ? null
        : {
            value: extras.orders,
            unit: t("workspaceHome.unitOrders", { count: extras.orders }),
          },
    action: {
      label: t("workspaceHome.newOrder"),
      href: "#/orders?action=create",
    },
  },
};

function useTodaySummary(): [Counts, () => void] {
  const auth = useAuth();
  const { capability, sessionExpired } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [state, setState] = useState<Counts>(() => {
    const day = localDay();
    const cached = cachedDashboard(capability, day);
    return cached
      ? { status: "ready", day, value: cached }
      : { status: "loading" };
  });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!authorized) return;
    const controller = new AbortController();
    const day = localDay();
    getDashboard(capability, controller.signal, day)
      .then((value) => {
        if (controller.signal.aborted) return;
        // Tiles read both blocks; a summary without them counts as unavailable, not a crash.
        const complete =
          typeof value === "object" &&
          (value as Partial<DashboardResponse>).counts != null &&
          (value as Partial<DashboardResponse>).overview != null;
        if (complete) rememberDashboard(capability, day, value);
        setState(
          complete ? { status: "ready", day, value } : { status: "error" },
        );
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted || isExpectedAuthCancellation(error))
          return;
        if (error instanceof ApiError && error.status === 401) sessionExpired();
        // A failed quiet re-read keeps the counts already on screen only for the same day.
        else
          setState((current) =>
            current.status === "ready" && current.day === day
              ? current
              : { status: "error" },
          );
      });
    return () => {
      controller.abort();
    };
  }, [attempt, authorized, capability, sessionExpired]);
  return [
    state,
    () => {
      setState({ status: "loading" });
      setAttempt((value) => value + 1);
    },
  ];
}

/**
 * Optional reads behind Explore and Sourcing indicators. Each settles on its own; a failed
 * one only leaves its indicator out, and nothing is read for Collection or Activity.
 */
function useGlanceExtras(id: WorkspaceHomeId): GlanceExtras {
  const auth = useAuth();
  const { capability } = auth;
  const authorized =
    auth.state.status === "authenticated" && capability.isAuthorized();
  const [extras, setExtras] = useState<{ id: WorkspaceHomeId } & GlanceExtras>(
    () => ({ ...cachedWorkspaceExtras(capability, id), id }),
  );
  useEffect(() => {
    if (!authorized || (id !== "explore" && id !== "sourcing")) return;
    const controller = new AbortController();
    const { signal } = controller;
    const settle = (patch: GlanceExtras) => {
      if (signal.aborted) return;
      rememberWorkspaceExtras(capability, id, patch);
      setExtras((value) => ({
        ...(value.id === id ? value : { id }),
        ...patch,
      }));
    };
    const ignore = () => undefined;
    if (id === "explore") {
      getNativeOverview(
        { q: "", scope: "all", withRange: false, record: [] },
        0,
        capability,
        signal,
      ).then((native) => {
        settle({ native });
      }, ignore);
      getCollectionProvenanceMap(capability, signal).then((origins) => {
        settle({ origins });
      }, ignore);
    } else {
      listSuppliers(capability, signal).then((items) => {
        settle({ suppliers: items.length });
      }, ignore);
      listOrders("", "", 0, capability, signal, 1).then((page) => {
        settle({ orders: page.total });
      }, ignore);
    }
    return () => {
      controller.abort();
    };
  }, [authorized, capability, id]);
  return extras.id === id ? extras : {};
}

/**
 * A workspace's home: one tile per sub-section with what it holds, a count where the Today
 * summary already has one, direct links to its views and its usual first action.
 */
export function WorkspaceHome({ id }: { id: WorkspaceHomeId }) {
  const titleId = useId();
  const workspace = workspaces.find((item) => item.id === id);
  const [counts, retry] = useTodaySummary();
  const extras = useGlanceExtras(id);
  const glanceId = useId();
  if (!workspace) return null;
  const kpis =
    counts.status === "ready" ? glanceKpis(id, counts.value, extras) : [];
  const sections = workspace.destinations.filter((item) => item.section !== id);
  return (
    <section
      aria-labelledby={titleId}
      className="workspace ui-page workspace-home"
    >
      <PageFrame
        title={workspace.label}
        titleId={titleId}
        eyebrow={t("workspaceHome.overview")}
        description={workspace.summary}
      />
      {counts.status === "error" && (
        <p className="notice workspace-home__notice" role="status">
          {t("workspaceHome.countsCouldNotBeLoaded")}{" "}
          <button type="button" className="button--quiet" onClick={retry}>
            {t("workspaceHome.retryCounts")}
          </button>
        </p>
      )}
      {kpis.length > 0 && (
        <section className="workspace-home__glance" aria-labelledby={glanceId}>
          <h2 id={glanceId}>
            {t("workspaceHome.across", { label: workspace.label })}
          </h2>
          <dl>
            {kpis.map((kpi) => (
              <div key={kpi.label}>
                <dt>
                  {kpi.href ? <a href={kpi.href}>{kpi.label}</a> : kpi.label}
                </dt>
                <dd>
                  <strong>{kpi.value}</strong>
                  {kpi.hint && <span>{kpi.hint}</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
      <SectionTiles
        label={workspace.label}
        sections={sections}
        counts={counts}
        extras={extras}
      />
    </section>
  );
}

/** One tile per section: name, count where already fetched, description, links and first action. */
function SectionTiles({
  label,
  sections,
  counts,
  extras = {},
}: {
  label: string;
  sections: readonly Destination[];
  counts: Counts;
  extras?: GlanceExtras;
}) {
  return (
    <ul
      className="workspace-home__tiles"
      aria-label={t("workspaceHome.sections", { label })}
    >
      {sections.map((item) => {
        const tile = tiles[item.section] ?? {};
        const ready = counts.status === "ready" ? counts.value : null;
        const count = ready && tile.count ? tile.count(ready) : null;
        const extraCount = tile.extraCount ? tile.extraCount(extras) : null;
        const detail = ready && tile.detail ? tile.detail(ready) : null;
        return (
          <li key={item.section} className="workspace-home__tile">
            <h2>
              <a href={`#/${item.section}`}>
                <Icon name={item.icon} />
                <span>{item.label}</span>
              </a>
            </h2>
            {tile.count && (
              <p className="workspace-home__count">
                {count ? (
                  <>
                    <strong>{count.value}</strong> {count.unit}
                  </>
                ) : counts.status === "loading" ? (
                  <span className="workspace-home__placeholder">
                    {t("workspaceHome.loadingCount")}
                  </span>
                ) : (
                  <span className="workspace-home__placeholder">
                    {t("workspaceHome.countUnavailable")}
                  </span>
                )}
              </p>
            )}
            {!tile.count && extraCount && (
              <p className="workspace-home__count">
                <strong>{extraCount.value}</strong> {extraCount.unit}
              </p>
            )}
            <p className="workspace-home__description">
              {sectionDescriptions[item.section]}
            </p>
            {detail && <p className="workspace-home__detail">{detail}</p>}
            {(tile.links ?? tile.action) && (
              <p className="workspace-home__links">
                {tile.links?.map((link) => (
                  <a key={link.href} href={link.href}>
                    {link.label}
                  </a>
                ))}
                {tile.action && (
                  <a className="workspace-home__action" href={tile.action.href}>
                    {tile.action.label}
                  </a>
                )}
              </p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Settings overview (SHELL-A11Y-001 UX-01): the Settings rail item opens this page, which lists
 * every Settings section with what it holds. Settings has no counts.
 */
export function SettingsOverview() {
  const titleId = useId();
  const auth = useAuth();
  const workspace = workspaces.find((item) => item.id === "settings");
  if (!workspace) return null;
  const demoReadOnly =
    auth.state.status === "authenticated" && auth.state.session.demo_readonly;
  const sections = workspace.destinations.filter(
    (item) =>
      item.section !== "settings-overview" &&
      !(demoReadOnly && demoHiddenSettingsSections.has(item.section)),
  );
  return (
    <section
      aria-labelledby={titleId}
      className="workspace ui-page workspace-home"
    >
      <PageFrame
        title={workspace.label}
        titleId={titleId}
        eyebrow={t("workspaceHome.overview")}
        description={workspace.summary}
      />
      <SectionTiles
        label={workspace.label}
        sections={sections}
        counts={{ status: "loading" }}
      />
    </section>
  );
}
