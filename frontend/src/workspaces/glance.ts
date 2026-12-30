import type { DashboardResponse } from "../collection/api";
import type { Overview as NativeOverview } from "../native-ranges/api";
import type { ProvenanceMapResponse } from "../provenance-map/api";
import type { WorkspaceHomeId } from "../shell/navigation";
import { getT } from "../i18n";
import { workspacesCatalog } from "../i18n/catalogs/workspaces";
const t = getT(workspacesCatalog);

/** Reads beyond the Today summary that a workspace home may add; each is optional. */
export interface GlanceExtras {
  native?: NativeOverview;
  origins?: ProvenanceMapResponse;
  suppliers?: number;
  orders?: number;
}

export interface GlanceKpi {
  label: string;
  value: string;
  hint?: string;
  href?: string;
  /** Its read is still running: the cell keeps its place and `value` is empty. */
  pending?: true;
}

/** The pages with indicators: the workspace pages and Spending (SHELL-NAV-001). */
export type GlancePage = WorkspaceHomeId | "sourcing";

export type GlanceSource = "summary" | keyof GlanceExtras;

/** One place in the strip: the read it depends on and what that read says. */
interface GlanceSlot {
  source: GlanceSource;
  /** Left out where the label depends on the answer. */
  label?: string;
  href?: string;
  build: (
    value: DashboardResponse | null,
    extras: GlanceExtras,
  ) => GlanceKpi | null;
}

const percent = (part: number, whole: number) =>
  `${String(Math.round((part / whole) * 100))}%`;

const summarySlot = (
  build: (value: DashboardResponse) => GlanceKpi | null,
  label?: string,
  href?: string,
): GlanceSlot => ({
  source: "summary",
  label,
  href,
  build: (value) => (value ? build(value) : null),
});

function extraSlot<K extends keyof GlanceExtras>(
  source: K,
  label: string,
  href: string,
  build: (
    extra: NonNullable<GlanceExtras[K]>,
  ) => Pick<GlanceKpi, "value" | "hint"> | null,
): GlanceSlot {
  return {
    source,
    label,
    href,
    build: (_value, extras) => {
      const extra = extras[source];
      const shown = extra === undefined ? null : build(extra);
      return shown && { label, href, ...shown };
    },
  };
}

function germinationRecorded({
  overview,
}: DashboardResponse): GlanceKpi | null {
  const recorded =
    overview.sowings_with_germination + overview.sowings_zero_germination;
  const base = recorded + overview.sowings_unknown_germination;
  return base > 0
    ? {
        label: t("glance.germinationRecorded"),
        value: percent(recorded, base),
        hint: t("glance.ofSowingsWithoutACount", {
          with_germination: String(recorded),
          total: String(base),
          sowings_unknown_germination: String(
            overview.sowings_unknown_germination,
          ),
        }),
        href: "#/sowings",
      }
    : null;
}

const slots: Record<GlancePage, readonly GlanceSlot[]> = {
  collection: [
    summarySlot(
      ({ overview }) => ({
        label: t("glance.speciesInYourMaterial"),
        value: String(overview.current_identities),
        hint: t("glance.botanicalIdentitiesWithActiveRecords"),
        href: "#/identities",
      }),
      t("glance.speciesInYourMaterial"),
      "#/identities",
    ),
    summarySlot(
      ({ counts }) => ({
        label: t("glance.activeRecords"),
        value: String(
          counts.active_seed_lots +
            counts.active_sowings +
            counts.active_plants +
            counts.active_plant_groups,
        ),
        hint: t("glance.seedLotsSowingsPlantsAnd"),
      }),
      t("glance.activeRecords"),
    ),
    summarySlot(
      germinationRecorded,
      t("glance.germinationRecorded"),
      "#/sowings",
    ),
    summarySlot(
      ({ overview }) => ({
        label: t("glance.workDueThisWeek"),
        value: String(overview.next_seven_days),
        hint: t("glance.overdue", { overdue: String(overview.overdue) }),
        href: "#/schedule?window=next_seven_days",
      }),
      t("glance.workDueThisWeek"),
      "#/schedule?window=next_seven_days",
    ),
  ],
  activity: [
    summarySlot(
      ({ counts }) => ({
        label: t("glance.journalEntries"),
        value: String(counts.events),
        hint: t("glance.careAndObservationsRecorded"),
        href: "#/events",
      }),
      t("glance.journalEntries"),
      "#/events",
    ),
    summarySlot(
      ({ overview }) => ({
        label: t("glance.overduePlain"),
        value: String(overview.overdue),
        hint: t("glance.dueToday", { due_today: String(overview.due_today) }),
        href: "#/schedule",
      }),
      t("glance.overduePlain"),
      "#/schedule",
    ),
    summarySlot(
      ({ overview }) => ({
        label: t("glance.next7Days"),
        value: String(overview.next_seven_days),
        hint: t("glance.plannedTasks"),
        href: "#/schedule?view=calendar",
      }),
      t("glance.next7Days"),
      "#/schedule?view=calendar",
    ),
    summarySlot((value) =>
      value.overview.sowings_unknown_germination > 0
        ? {
            label: t("glance.germinationToCheck"),
            value: String(value.overview.sowings_unknown_germination),
            hint: t("glance.sowingsWithoutAGerminationCount"),
            href: "#/sowings",
          }
        : germinationRecorded(value),
    ),
  ],
  explore: [
    summarySlot(
      ({ counts, overview }) => ({
        label: t("glance.botanicalIdentities"),
        value: String(counts.botanical_identities),
        hint: t("glance.inCurrentMaterial", {
          current: String(overview.current_identities),
        }),
        href: "#/identities",
      }),
      t("glance.botanicalIdentities"),
      "#/identities",
    ),
    summarySlot(
      ({ overview }) =>
        overview.current_identities > 0
          ? {
              label: t("glance.wfoConfirmed"),
              value: percent(
                overview.identities_with_wfo,
                overview.current_identities,
              ),
              hint: t("glance.ofCurrentIdentities", {
                identities_with_wfo: String(overview.identities_with_wfo),
                current: overview.current_identities,
              }),
              href: "#/taxonomy",
            }
          : null,
      t("glance.wfoConfirmed"),
      "#/taxonomy",
    ),
    summarySlot(
      ({ overview }) =>
        overview.current_identities > 0
          ? {
              label: t("glance.withAProfile"),
              value: percent(
                overview.identities_with_profile,
                overview.current_identities,
              ),
              hint: t("glance.identitiesWithProfileOfCurrentCurrent", {
                identities_with_profile: String(
                  overview.identities_with_profile,
                ),
                current: overview.current_identities,
              }),
              href: "#/identities",
            }
          : null,
      t("glance.withAProfile"),
      "#/identities",
    ),
    extraSlot(
      "native",
      t("glance.nativeRangeRecorded"),
      "#/native-ranges",
      (native) =>
        native.represented > 0
          ? {
              value: percent(native.with_range, native.represented),
              hint: t("glance.ofTerritories", {
                with_range: String(native.with_range),
                represented: String(native.represented),
                length: native.territories.length,
              }),
            }
          : null,
    ),
    extraSlot("origins", t("glance.originSitesMapped"), "#/map", (origins) =>
      origins.total_provenance_sites > 0
        ? {
            value: String(
              origins.total_provenance_sites - origins.coordinate_less_sites,
            ),
            hint: t("glance.ofRecordedSites", {
              total_provenance_sites: origins.total_provenance_sites,
            }),
          }
        : null,
    ),
  ],
  sourcing: [
    extraSlot("suppliers", t("glance.suppliers"), "#/suppliers", (count) => ({
      value: String(count),
      hint: t("glance.nurseriesSeedBanksAndPeople"),
    })),
    extraSlot("orders", t("glance.orders"), "#/orders", (count) => ({
      value: String(count),
      hint: t("glance.recordedPurchases"),
    })),
    summarySlot(
      ({ overview }) => ({
        label: t("glance.lotsWithoutAnOrder"),
        value: String(overview.purchase_packets_without_order),
        hint: t("glance.purchasedSeedLotsNotLinked"),
        href: "#/seeds",
      }),
      t("glance.lotsWithoutAnOrder"),
      "#/seeds",
    ),
    summarySlot(
      ({ overview }) => ({
        label: t("glance.speciesSourcedAndHeld"),
        value: String(overview.current_identities),
        hint: t("glance.botanicalIdentitiesWithActiveRecords"),
        href: "#/identities",
      }),
      t("glance.speciesSourcedAndHeld"),
      "#/identities",
    ),
  ],
};

/**
 * Cross-section indicators for a workspace home: each combines what several sections hold
 * (UI-POLISH-004). Every value comes from an existing read. An indicator whose read is still
 * running keeps its place as `pending`; one whose read failed or whose base is zero is left out
 * rather than shown as 0%.
 */
export function glanceKpis(
  id: GlancePage,
  value: DashboardResponse | null,
  extras: GlanceExtras,
  pending: ReadonlySet<GlanceSource> = new Set(),
): GlanceKpi[] {
  return slots[id].flatMap((slot): GlanceKpi[] => {
    if (pending.has(slot.source))
      return [
        {
          label: slot.label ?? "",
          value: "",
          href: slot.href,
          pending: true,
        },
      ];
    const kpi = slot.build(value, extras);
    return kpi ? [kpi] : [];
  });
}
