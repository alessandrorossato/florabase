import { PageFrame } from "../components/PageFrame";
import { useId } from "react";

import type { ProtectedRequestCapability } from "../auth/api";
import { useAuth } from "../auth/context";
import {
  cachedDashboard,
  getDashboard,
  rememberDashboard,
  type DashboardResponse,
} from "../collection/api";
import { cachedWorkspaceExtras, rememberWorkspaceExtras } from "./extrasCache";
import { useLocalDay } from "../collection/useLocalDay";
import type { AsyncState } from "../components/async/asyncState";
import {
  Skeleton,
  SkeletonText,
  SkeletonValue,
} from "../components/async/Skeleton";
import { StaleNotice } from "../components/async/StaleNotice";
import { useAsyncResource } from "../components/async/useAsyncResource";
import { useFailingRefresh } from "../components/async/useFailingRefresh";
import { Icon } from "../components/Icon";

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
import { glanceKpis, type GlanceExtras, type GlanceSource } from "./glance";
import "./workspace-home.css";
import { getT } from "../i18n";
import { workspacesCatalog } from "../i18n/catalogs/workspaces";
const t = getT(workspacesCatalog);

interface TileLink {
  label: string;
  href: string;
}

/** What a sub-section tile says. Counts come only from already-fetched workspace reads; none is inferred. */
interface Tile {
  count?: (value: DashboardResponse) => { value: number; unit: string };
  extraCount?: (extras: GlanceExtras) => { value: number; unit: string } | null;
  /** The read behind `extraCount`; its line keeps its place until that read answers. */
  extraSource?: keyof GlanceExtras;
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
    extraSource: "origins",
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
    extraSource: "suppliers",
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
    extraSource: "orders",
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

function useTodaySummary() {
  const day = useLocalDay();
  return useAsyncResource({
    resourceKey: day,
    initial: (owner) => cachedDashboard(owner, day),
    load: async (owner, signal) => {
      const value = await getDashboard(owner, signal, day);
      // Tiles read both blocks; a summary without them counts as unavailable, not a crash.
      const partial = value as Partial<DashboardResponse> | null;
      if (partial?.counts == null || partial.overview == null)
        throw new Error("incomplete dashboard summary");
      if (!signal.aborted) rememberDashboard(owner, day, value);
      return value;
    },
  });
}

/** One optional read behind an Explore or Sourcing indicator; it settles on its own. */
function useExtra<K extends keyof GlanceExtras>(
  home: WorkspaceHomeId,
  current: WorkspaceHomeId,
  key: K,
  load: (
    capability: ProtectedRequestCapability,
    signal: AbortSignal,
  ) => Promise<NonNullable<GlanceExtras[K]>>,
) {
  return useAsyncResource<NonNullable<GlanceExtras[K]>>({
    resourceKey: key,
    enabled: home === current,
    initial: (owner) => cachedWorkspaceExtras(owner, home)?.[key] ?? undefined,
    load: async (owner, signal) => {
      const value = await load(owner, signal);
      if (!signal.aborted)
        rememberWorkspaceExtras(owner, home, { [key]: value });
      return value;
    },
  });
}

/** Nothing extra is read for Collection or Activity. */
function useGlanceExtras(id: WorkspaceHomeId) {
  const reads = {
    native: useExtra("explore", id, "native", (owner, signal) =>
      getNativeOverview(
        { q: "", scope: "all", withRange: false, record: [] },
        0,
        owner,
        signal,
      ),
    ),
    origins: useExtra("explore", id, "origins", getCollectionProvenanceMap),
    suppliers: useExtra(
      "sourcing",
      id,
      "suppliers",
      async (owner, signal) => (await listSuppliers(owner, signal)).length,
    ),
    orders: useExtra(
      "sourcing",
      id,
      "orders",
      async (owner, signal) =>
        (await listOrders("", "", 0, owner, signal, 1)).total,
    ),
  };
  const used: (keyof GlanceExtras)[] =
    id === "explore"
      ? ["native", "origins"]
      : id === "sourcing"
        ? ["suppliers", "orders"]
        : [];
  const value = <T,>(state: AsyncState<T>) =>
    state.status === "ready" ? state.value : undefined;
  const extras: GlanceExtras = {
    native: value(reads.native.state),
    origins: value(reads.origins.state),
    suppliers: value(reads.suppliers.state),
    orders: value(reads.orders.state),
  };
  return {
    extras,
    pending: used.filter((key) => reads[key].state.status === "loading"),
    failed: used.filter((key) => reads[key].state.status === "error"),
    reload: (keys: readonly (keyof GlanceExtras)[]) => {
      for (const key of keys) reads[key].reload();
    },
  };
}

/**
 * A workspace's home: one tile per sub-section with what it holds, a count where the Today
 * summary already has one, direct links to its views and its usual first action.
 */
export function WorkspaceHome({ id }: { id: WorkspaceHomeId }) {
  const titleId = useId();
  const workspace = workspaces.find((item) => item.id === id);
  const { state: summary, reload } = useTodaySummary();
  const staleSummary = useFailingRefresh(summary);
  const more = useGlanceExtras(id);
  const glanceId = useId();
  if (!workspace) return null;
  const counts = summary.status === "ready" ? summary.value : null;
  const pending = new Set<GlanceSource>(more.pending);
  if (summary.status === "loading") pending.add("summary");
  const kpis = glanceKpis(id, counts, more.extras, pending);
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
      {pending.size > 0 && (
        <p className="sr-only" role="status">
          {t("workspaceHome.loadingCounts")}
        </p>
      )}
      {staleSummary && (
        <StaleNotice
          onRetry={reload}
          pending={summary.status === "ready" && summary.refresh === "pending"}
        />
      )}
      {(summary.status === "error" || more.failed.length > 0) && (
        <p className="notice workspace-home__notice" role="status">
          {summary.status === "error"
            ? t("workspaceHome.countsCouldNotBeLoaded")
            : t("workspaceHome.someCountsCouldNotBeLoaded")}{" "}
          <button
            type="button"
            className="button--quiet"
            onClick={() => {
              if (summary.status === "error") reload();
              more.reload(more.failed);
            }}
          >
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
            {kpis.map((kpi, index) => (
              <div
                key={kpi.label || index}
                aria-hidden={!kpi.label || undefined}
              >
                <dt>
                  {kpi.label && kpi.href ? (
                    <a href={kpi.href}>{kpi.label}</a>
                  ) : kpi.label === "" ? (
                    <Skeleton>
                      <SkeletonText />
                    </Skeleton>
                  ) : (
                    kpi.label
                  )}
                </dt>
                <dd>
                  <strong>{kpi.pending ? <SkeletonValue /> : kpi.value}</strong>
                  {kpi.pending ? (
                    <Skeleton className="workspace-home__hint">
                      <SkeletonText />
                    </Skeleton>
                  ) : (
                    kpi.hint && <span>{kpi.hint}</span>
                  )}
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
        extras={more.extras}
        pending={pending}
      />
    </section>
  );
}

const nothingPending: ReadonlySet<GlanceSource> = new Set();

/** One tile per section: name, count where already fetched, description, links and first action. */
function SectionTiles({
  label,
  sections,
  counts = null,
  extras = {},
  pending = nothingPending,
}: {
  label: string;
  sections: readonly Destination[];
  counts?: DashboardResponse | null;
  extras?: GlanceExtras;
  pending?: ReadonlySet<GlanceSource>;
}) {
  return (
    <ul
      className="workspace-home__tiles"
      aria-label={t("workspaceHome.sections", { label })}
    >
      {sections.map((item) => {
        const tile = tiles[item.section] ?? {};
        const waiting = pending.has("summary");
        const count = counts && tile.count ? tile.count(counts) : null;
        const extraCount = tile.extraCount ? tile.extraCount(extras) : null;
        const extraWaiting =
          tile.extraSource !== undefined && pending.has(tile.extraSource);
        const detail = counts && tile.detail ? tile.detail(counts) : null;
        return (
          <li key={item.section} className="workspace-home__tile">
            <h2>
              <a href={`#/${item.section}`}>
                <Icon name={item.icon} />
                <span>{item.label}</span>
              </a>
            </h2>
            {(tile.count ? waiting : extraWaiting) && (
              <p className="workspace-home__count" aria-hidden="true">
                <strong>
                  <SkeletonValue />
                </strong>
              </p>
            )}
            {tile.count && !waiting && (
              <p className="workspace-home__count">
                {count ? (
                  <>
                    <strong>{count.value}</strong> {count.unit}
                  </>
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
            {tile.detail && waiting && (
              <Skeleton className="workspace-home__detail">
                <SkeletonText />
              </Skeleton>
            )}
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
      <SectionTiles label={workspace.label} sections={sections} />
    </section>
  );
}
