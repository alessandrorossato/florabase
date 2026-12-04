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
}

const percent = (part: number, whole: number) =>
  `${String(Math.round((part / whole) * 100))}%`;

/**
 * Cross-section indicators for a workspace home: each combines what several sections hold
 * (UI-POLISH-004). Every value comes from an existing read; an indicator whose source is
 * missing or whose base is zero is left out rather than shown as 0%.
 */
export function glanceKpis(
  id: WorkspaceHomeId,
  value: DashboardResponse,
  extras: GlanceExtras,
): GlanceKpi[] {
  const { counts, overview } = value;
  const kpis: (GlanceKpi | null)[] = [];
  const germinationBase =
    overview.sowings_with_germination + overview.sowings_unknown_germination;
  const germination =
    germinationBase > 0
      ? {
          label: t("glance.germinationRecorded"),
          value: percent(overview.sowings_with_germination, germinationBase),
          hint: t("glance.ofSowingsWithoutACount", {
            sowings_unknown_germination: String(
              overview.sowings_unknown_germination,
            ),
          }),
          href: "#/sowings",
        }
      : null;
  if (id === "collection")
    kpis.push(
      {
        label: t("glance.speciesInYourMaterial"),
        value: String(overview.current_identities),
        hint: t("glance.botanicalIdentitiesWithActiveRecords"),
        href: "#/identities",
      },
      {
        label: t("glance.activeRecords"),
        value: String(
          counts.active_seed_lots +
            counts.active_sowings +
            counts.active_plants +
            counts.active_plant_groups,
        ),
        hint: t("glance.seedLotsSowingsPlantsAnd"),
      },
      germination,
      {
        label: t("glance.workDueThisWeek"),
        value: String(overview.next_seven_days),
        hint: t("glance.overdue", { overdue: String(overview.overdue) }),
        href: "#/schedule",
      },
    );
  if (id === "activity")
    kpis.push(
      {
        label: t("glance.journalEntries"),
        value: String(counts.events),
        hint: t("glance.careAndObservationsRecorded"),
        href: "#/events",
      },
      {
        label: t("glance.overduePlain"),
        value: String(overview.overdue),
        hint: t("glance.dueToday", { due_today: String(overview.due_today) }),
        href: "#/schedule",
      },
      {
        label: t("glance.next7Days"),
        value: String(overview.next_seven_days),
        hint: t("glance.plannedTasks"),
        href: "#/schedule?view=calendar",
      },
      overview.sowings_unknown_germination > 0
        ? {
            label: t("glance.germinationToCheck"),
            value: String(overview.sowings_unknown_germination),
            hint: t("glance.sowingsWithoutAGerminationCount"),
            href: "#/sowings",
          }
        : germination,
    );
  if (id === "explore") {
    const current = overview.current_identities;
    kpis.push(
      {
        label: t("glance.botanicalIdentities"),
        value: String(counts.botanical_identities),
        hint: t("glance.inCurrentMaterial", { current: String(current) }),
        href: "#/identities",
      },
      current > 0
        ? {
            label: t("glance.wfoConfirmed"),
            value: percent(overview.identities_with_wfo, current),
            hint: t("glance.ofCurrentIdentities", {
              identities_with_wfo: String(overview.identities_with_wfo),
              current: String(current),
            }),
            href: "#/taxonomy",
          }
        : null,
      current > 0
        ? {
            label: t("glance.withAProfile"),
            value: percent(overview.identities_with_profile, current),
            hint: t("glance.identitiesWithProfileOfCurrentCurrent", {
              identities_with_profile: String(overview.identities_with_profile),
              current: String(current),
            }),
            href: "#/identities",
          }
        : null,
      extras.native && extras.native.represented > 0
        ? {
            label: t("glance.nativeRangeRecorded"),
            value: percent(extras.native.with_range, extras.native.represented),
            hint: t("glance.ofTerritories", {
              with_range: String(extras.native.with_range),
              represented: String(extras.native.represented),
              length: String(extras.native.territories.length),
            }),
            href: "#/native-ranges",
          }
        : null,
      extras.origins && extras.origins.total_provenance_sites > 0
        ? {
            label: t("glance.originSitesMapped"),
            value: String(
              extras.origins.total_provenance_sites -
                extras.origins.coordinate_less_sites,
            ),
            hint: t("glance.ofRecordedSites", {
              total_provenance_sites: String(
                extras.origins.total_provenance_sites,
              ),
            }),
            href: "#/map",
          }
        : null,
    );
  }
  if (id === "sourcing")
    kpis.push(
      extras.suppliers === undefined
        ? null
        : {
            label: t("glance.suppliers"),
            value: String(extras.suppliers),
            hint: t("glance.nurseriesSeedBanksAndPeople"),
            href: "#/suppliers",
          },
      extras.orders === undefined
        ? null
        : {
            label: t("glance.orders"),
            value: String(extras.orders),
            hint: t("glance.recordedPurchases"),
            href: "#/orders",
          },
      {
        label: t("glance.lotsWithoutAnOrder"),
        value: String(overview.purchase_packets_without_order),
        hint: t("glance.purchasedSeedLotsNotLinked"),
        href: "#/seeds",
      },
      {
        label: t("glance.speciesSourcedAndHeld"),
        value: String(overview.current_identities),
        hint: t("glance.botanicalIdentitiesWithActiveRecords"),
        href: "#/identities",
      },
    );
  return kpis.filter((item): item is GlanceKpi => item !== null);
}
