import { useCanWrite } from "../auth/useCanWrite";
import { PageFrame } from "../components/PageFrame";
import { useId, useState, type ReactNode } from "react";

import type { ProtectedRequestCapability } from "../auth/api";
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
import { Icon, type IconName } from "../components/Icon";
import { useMediaQuery } from "../components/useMediaQuery";
import { COMPACT_QUERY } from "../components/usePhoneWidth";

import {
  visibleWorkspace,
  workspaces,
  type Destination,
  type Section,
  type Workspace,
} from "../shell/navigation";
import { opensOffline } from "../shell/offlinePages";
import { sectionDescriptions } from "../shell/sectionDescriptions";
import { getNativeOverview } from "../native-ranges/api";
import { getCollectionProvenanceMap } from "../provenance-map/api";
import { listSuppliers } from "../suppliers/api";
import { listOrders } from "../orders/api";
import { SpendingBlock } from "./SpendingBlock";
import {
  glanceKpis,
  type GlanceExtras,
  type GlanceKpi,
  type GlancePage,
  type GlanceSource,
} from "./glance";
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
  /** The count in a phone or tablet tile: one short line under the name. */
  short?: (count: number) => string;
  links?: TileLink[];
  action?: TileLink;
}

const tiles: Partial<Record<Section, Tile>> = {
  seeds: {
    short: (count) => t("workspaceHome.compactActive", { count }),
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
    short: (count) => t("workspaceHome.compactActive", { count }),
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
    short: (count) => t("workspaceHome.compactActive", { count }),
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
    short: (count) => t("workspaceHome.compactEntries", { count }),
    count: (value) => ({
      value: value.counts.events,
      unit: t("workspaceHome.unitRecordedEntries", {
        count: value.counts.events,
      }),
    }),
  },
  schedule: {
    short: (count) => t("workspaceHome.compactDueToday", { count }),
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
    short: (count) => t("workspaceHome.compactHeld", { count }),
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
    short: (count) => t("workspaceHome.compactSites", { count }),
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
    action: {
      label: t("workspaceHome.newSupplier"),
      href: "#/suppliers?action=create",
    },
  },
  orders: {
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

/** One optional read behind an Explore or Spending indicator; it settles on its own. */
function useExtra<K extends keyof GlanceExtras>(
  home: GlancePage,
  current: GlancePage,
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
function useGlanceExtras(id: GlancePage) {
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

/** One link of a phone or tablet page. */
interface CompactTile {
  section: Section;
  href: string;
  label: string;
  icon: IconName;
}

interface TileGroup<T> {
  id: string;
  label: string | null;
  items: T[];
}

const compactTile = (item: Destination): CompactTile => ({
  section: item.section,
  href: `#/${item.section}`,
  label: item.label,
  icon: item.icon,
});

const mapIcons: Record<string, IconName> = {
  "#/map": "pin",
  "#/species-distribution": "layers",
  "#/native-ranges": "plant",
};

/**
 * A workspace's links on a phone or tablet: its own groups; Explore, whose side panel is one
 * list, sorts its pages here and names Geography's maps beside it.
 */
function compactGroups(workspace: Workspace): TileGroup<CompactTile>[] {
  if (workspace.groups)
    return workspace.groups.map((group) => ({
      id: group.id,
      label: group.label,
      items: group.destinations.map(compactTile),
    }));
  const pages = workspace.destinations.filter(
    (item) => item.section !== workspace.id,
  );
  if (workspace.id !== "explore")
    return [{ id: "pages", label: null, items: pages.map(compactTile) }];
  const maps = pages.filter((item) => item.section === "geography");
  const pictures = pages.filter((item) => item.section === "media");
  const order: Section[] = ["identities", "taxonomy", "lineage", "enrichment"];
  const species = pages
    .filter((item) => !maps.includes(item) && !pictures.includes(item))
    .sort((a, b) => order.indexOf(a.section) - order.indexOf(b.section));
  return [
    {
      id: "species",
      label: t("workspaceHome.species"),
      items: species.map(compactTile),
    },
    {
      id: "maps",
      label: t("workspaceHome.maps"),
      items: maps.flatMap((item) => [
        compactTile(item),
        ...(item.pages ?? []).map((page) => ({
          section: item.section,
          href: page.href,
          label: page.label,
          icon: mapIcons[page.href] ?? item.icon,
        })),
      ]),
    },
    {
      id: "pictures",
      label: t("workspaceHome.pictures"),
      items: pictures.map(compactTile),
    },
  ];
}

/**
 * A workspace's page. On a computer: its indicators, then one tile per page with what it holds,
 * its count, direct links to its views and its usual first action. On a phone or tablet its
 * links come first, as compact tiles by group, and the indicators follow (SHELL-NAV-001).
 * `sourcing` is Spending: the indicators and totals, without tiles.
 */
export function WorkspaceHome({
  id,
  noConnection = false,
}: {
  id: GlancePage;
  /** The server does not answer: pages that need it say so, and missing counts are left out. */
  noConnection?: boolean;
}) {
  const titleId = useId();
  const compact = useMediaQuery(COMPACT_QUERY);
  const found = workspaces.find((item) => item.id === id);
  const workspace = found && visibleWorkspace(found, false);
  const spending = id === "sourcing";
  const { state: summary, reload } = useTodaySummary();
  const staleSummary = useFailingRefresh(summary);
  const more = useGlanceExtras(id);
  const counts = summary.status === "ready" ? summary.value : null;
  const pending = new Set<GlanceSource>(more.pending);
  if (summary.status === "loading") pending.add("summary");
  const failed = summary.status === "error" || more.failed.length > 0;
  const notices = (
    <>
      {staleSummary && (
        <StaleNotice
          onRetry={reload}
          pending={summary.status === "ready" && summary.refresh === "pending"}
        />
      )}
      {failed && !noConnection && (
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
    </>
  );
  const compactCollection = compact && id === "collection";
  const glance = (
    <Glance
      label={
        spending
          ? t("workspaceHome.suppliersAndOrders")
          : t("workspaceHome.across", { label: workspace?.label ?? "" })
      }
      kpis={glanceKpis(id, counts, more.extras, pending)}
      collapsibleHints={compactCollection}
    />
  );
  const shared = { counts, extras: more.extras, pending, noConnection };
  return (
    <section
      aria-labelledby={titleId}
      className={`workspace ui-page workspace-home${compact ? " workspace-home--compact" : ""}${id === "collection" ? " workspace-home--collection" : ""}`}
    >
      <PageFrame
        title={spending ? t("workspaceHome.spending") : workspace?.label}
        titleId={titleId}
        eyebrow={
          spending ? t("workspaceHome.collection") : t("workspaceHome.overview")
        }
        description={
          spending ? sectionDescriptions.sourcing : workspace?.summary
        }
      />
      {pending.size > 0 && (
        <p className="sr-only" role="status">
          {t("workspaceHome.loadingCounts")}
        </p>
      )}
      {workspace && compact ? (
        compactCollection ? (
          <>
            {notices}
            {glance}
            <CompactTiles
              label={workspace.label}
              groups={compactGroups(workspace)}
              {...shared}
            />
          </>
        ) : (
          <>
            <CompactTiles
              label={workspace.label}
              groups={compactGroups(workspace)}
              {...shared}
            />
            {notices}
            {glance}
          </>
        )
      ) : (
        <>
          {notices}
          {glance}
          {spending && <SpendingBlock />}
          {workspace && <SectionTiles workspace={workspace} {...shared} />}
        </>
      )}
    </section>
  );
}

/** The indicators that combine a workspace's pages. */
function Glance({
  label,
  kpis,
  collapsibleHints = false,
}: {
  label: string;
  kpis: readonly GlanceKpi[];
  collapsibleHints?: boolean;
}) {
  const glanceId = useId();
  const listId = useId();
  const [showHints, setShowHints] = useState(false);
  if (kpis.length === 0) return null;
  const hasHints = kpis.some((kpi) => !kpi.pending && Boolean(kpi.hint));
  return (
    <section className="workspace-home__glance" aria-labelledby={glanceId}>
      {collapsibleHints ? (
        <div className="workspace-home__glance-header">
          <h2 id={glanceId}>{label}</h2>
          {hasHints && (
            <button
              type="button"
              className="button--quiet workspace-home__notes-toggle"
              aria-expanded={showHints}
              aria-controls={listId}
              onClick={() => {
                setShowHints((open) => !open);
              }}
            >
              {showHints
                ? t("workspaceHome.hideMetricDetails")
                : t("workspaceHome.metricDetails")}
            </button>
          )}
        </div>
      ) : (
        <h2 id={glanceId}>{label}</h2>
      )}
      <dl id={listId}>
        {kpis.map((kpi, index) => (
          <div key={kpi.label || index} aria-hidden={!kpi.label || undefined}>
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
              {kpi.pending
                ? !collapsibleHints && (
                    <Skeleton className="workspace-home__hint">
                      <SkeletonText />
                    </Skeleton>
                  )
                : kpi.hint &&
                  (!collapsibleHints || showHints) && <span>{kpi.hint}</span>}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

interface TileReads {
  counts: DashboardResponse | null;
  extras: GlanceExtras;
  pending: ReadonlySet<GlanceSource>;
  noConnection: boolean;
}

/** What a tile's count is now: its value, still being read, or nothing to say. */
function tileCount(tile: Tile, { counts, extras, pending }: TileReads) {
  if (tile.count)
    return {
      waiting: pending.has("summary"),
      value: counts ? tile.count(counts) : null,
    };
  return {
    waiting: tile.extraSource !== undefined && pending.has(tile.extraSource),
    value: tile.extraCount?.(extras) ?? null,
  };
}

/** One list per group, under the group's name; a single unnamed group is named by the page. */
function TileGroups<T>({
  label,
  className,
  groups,
  children,
}: {
  label: string;
  className: string;
  groups: readonly TileGroup<T>[];
  children: (item: T) => ReactNode;
}) {
  const baseId = useId();
  return groups.map((group) => {
    const headingId = `${baseId}-${group.id}`;
    return (
      <div key={group.id} className="workspace-home__group">
        {group.label !== null && <h2 id={headingId}>{group.label}</h2>}
        <ul
          className={className}
          aria-labelledby={group.label === null ? undefined : headingId}
          aria-label={
            group.label === null
              ? t("workspaceHome.sections", { label })
              : undefined
          }
        >
          {group.items.map(children)}
        </ul>
      </div>
    );
  });
}

/** Phone and tablet: icon, name and one short line; the whole tile is the link. */
function CompactTiles({
  label,
  groups,
  ...reads
}: TileReads & {
  label: string;
  groups: readonly TileGroup<CompactTile>[];
}) {
  return (
    <TileGroups
      label={label}
      className="workspace-home__compact"
      groups={groups}
    >
      {(item) => {
        // A view shares its section's reads but not its count, except where the count is its own.
        const tile =
          item.href === `#/${item.section}` ? tiles[item.section] : undefined;
        const { waiting, value } = tileCount(tile ?? {}, reads);
        const away = reads.noConnection && !opensOffline(item.section);
        return (
          <li key={item.href}>
            <a
              href={item.href}
              className={away ? "workspace-home__away" : undefined}
            >
              <Icon name={item.icon} />
              <span>
                <span className="workspace-home__name">{item.label}</span>{" "}
                {away ? (
                  <span className="workspace-home__short">
                    {t("workspaceHome.needsConnection")}
                  </span>
                ) : waiting ? (
                  <span className="workspace-home__short" aria-hidden="true">
                    <SkeletonValue />
                  </span>
                ) : (
                  value &&
                  tile?.short && (
                    <span className="workspace-home__short">
                      {tile.short(value.value)}
                    </span>
                  )
                )}
              </span>
            </a>
          </li>
        );
      }}
    </TileGroups>
  );
}

/** Computer: name, count where already fetched, description, links and first action. */
function SectionTiles({
  workspace,
  ...reads
}: TileReads & { workspace: Workspace }) {
  const canWrite = useCanWrite();
  const { counts, pending, noConnection } = reads;
  const groups: TileGroup<Destination>[] = workspace.groups
    ? workspace.groups.map((group) => ({
        id: group.id,
        label: group.label,
        items: group.destinations,
      }))
    : [
        {
          id: "pages",
          label: null,
          items: workspace.destinations.filter(
            (item) => item.section !== workspace.id,
          ),
        },
      ];
  const TileHeading = workspace.groups ? "h3" : "h2";
  const listClassName =
    workspace.id === "collection"
      ? "workspace-home__tiles workspace-home__tiles--collection"
      : "workspace-home__tiles";
  const renderTile = (item: Destination) => {
    const tile = tiles[item.section] ?? {};
    const action = canWrite ? tile.action : undefined;
    const { waiting, value } = tileCount(tile, reads);
    const detail = counts && tile.detail ? tile.detail(counts) : null;
    const away = noConnection && !opensOffline(item.section);
    return (
      <li
        key={item.section}
        className={`workspace-home__tile${away ? " workspace-home__away" : ""}`}
      >
        <TileHeading>
          <a href={`#/${item.section}`}>
            <Icon name={item.icon} />
            <span>{item.label}</span>
          </a>
        </TileHeading>
        {away && (
          <p className="workspace-home__count">
            {t("workspaceHome.needsConnection")}
          </p>
        )}
        {!away && waiting && (
          <p className="workspace-home__count" aria-hidden="true">
            <strong>
              <SkeletonValue />
            </strong>
          </p>
        )}
        {!away && !waiting && value && (
          <p className="workspace-home__count">
            <strong>{value.value}</strong> {value.unit}
          </p>
        )}
        {!away && !waiting && !value && tile.count && !noConnection && (
          <p className="workspace-home__count">
            <span className="workspace-home__placeholder">
              {t("workspaceHome.countUnavailable")}
            </span>
          </p>
        )}
        <p className="workspace-home__description">
          {sectionDescriptions[item.section]}
        </p>
        {detail && <p className="workspace-home__detail">{detail}</p>}
        {tile.detail && pending.has("summary") && (
          <Skeleton className="workspace-home__detail">
            <SkeletonText />
          </Skeleton>
        )}
        {(tile.links ?? action) && (
          <p className="workspace-home__links">
            {tile.links?.map((link) => (
              <a key={link.href} href={link.href}>
                {link.label}
              </a>
            ))}
            {action && (
              <a className="workspace-home__action" href={action.href}>
                {action.label}
              </a>
            )}
          </p>
        )}
      </li>
    );
  };
  if (workspace.id === "collection" && groups.length === 3) {
    return (
      <>
        <TileGroups
          label={workspace.label}
          className={listClassName}
          groups={[groups[0]]}
        >
          {renderTile}
        </TileGroups>
        <div className="workspace-home__group-pair">
          <TileGroups
            label={workspace.label}
            className={`${listClassName} workspace-home__tiles--pair-2`}
            groups={[groups[1]]}
          >
            {renderTile}
          </TileGroups>
          <TileGroups
            label={workspace.label}
            className={`${listClassName} workspace-home__tiles--pair-4`}
            groups={[groups[2]]}
          >
            {renderTile}
          </TileGroups>
        </div>
      </>
    );
  }
  return (
    <TileGroups
      label={workspace.label}
      className={listClassName}
      groups={groups}
    >
      {renderTile}
    </TileGroups>
  );
}
