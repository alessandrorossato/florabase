import type { ProtectedRequestCapability } from "../../auth/api";
import { listBotanicalIdentities } from "../../botanical-identities/api";
import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";
import { listPlants } from "../../plants/api";
import { listSowings } from "../../sowings/api";
import type { TourStep } from "../tour/types";

const t = getT(shellCatalog);

export const DEMO_INSTALL_URL =
  "https://github.com/alessandrorossato/florabase/blob/main/docs/operate/installation.md";
export const DEMO_TOUR_DISMISSED_KEY = "florabase.demo.tour-dismissed.v1";

export interface DemoTourTargets {
  readonly figIdentityId: string | null;
  readonly figPlantId: string | null;
  readonly sowingId: string | null;
}

export const EMPTY_DEMO_TOUR_TARGETS: DemoTourTargets = {
  figIdentityId: null,
  figPlantId: null,
  sowingId: null,
};

function matchesText(
  value: string | null | undefined,
  expected: string,
): boolean {
  return (value ?? "").trim().toLowerCase() === expected;
}

/**
 * Resolves the showcase fig botanical identity (Ficus carica 'Dottato'), its
 * plant ("Fig, mother tree") and one finished sowing ("Tomatoes, first year") using existing read-only endpoints.
 * Any failure or missing record degrades cleanly to `null` so the step opens
 * the matching list instead.
 */
export async function resolveDemoTourTargets(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<DemoTourTargets> {
  const [identitiesResult, plantsResult, sowingsResult] =
    await Promise.allSettled([
      listBotanicalIdentities(capability, signal),
      listPlants(capability, signal),
      listSowings(capability, signal),
    ]);

  let figIdentityId: string | null = null;
  if (identitiesResult.status === "fulfilled") {
    const identities = identitiesResult.value;
    const exactFig = identities.find(
      (item) =>
        matchesText(item.scientific_name, "ficus carica") &&
        matchesText(item.cultivar_name, "dottato"),
    );
    const anyFig =
      exactFig ??
      identities.find((item) =>
        matchesText(item.scientific_name, "ficus carica"),
      );
    figIdentityId = anyFig?.id ?? null;
  }

  let figPlantId: string | null = null;
  if (plantsResult.status === "fulfilled") {
    const plants = plantsResult.value;
    const motherTree = plants.find((item) =>
      matchesText(item.label, "fig, mother tree"),
    );
    const fallbackFigPlant =
      motherTree ??
      (figIdentityId
        ? plants.find((item) => item.botanical_identity_id === figIdentityId)
        : undefined);
    figPlantId = fallbackFigPlant?.id ?? null;
  }

  const sowingId =
    sowingsResult.status === "fulfilled"
      ? (sowingsResult.value.find((item) =>
          matchesText(item.label, "tomatoes, first year"),
        )?.id ?? null)
      : null;

  return { figIdentityId, figPlantId, sowingId };
}

export function buildDemoTourSteps(
  targets: DemoTourTargets = EMPTY_DEMO_TOUR_TARGETS,
): readonly TourStep[] {
  return [
    {
      id: "today",
      href: "#/dashboard",
      workspaceLabel: t("demoTour.today"),
      title: t("demoTour.todayTitle"),
      body: t("demoTour.todayBody"),
      hint: t("demoTour.todayHint"),
    },
    {
      id: "section",
      href: "#/plants?view=gallery",
      workspaceLabel: t("demoTour.collectionPlants"),
      title: t("demoTour.sectionTitle"),
      body: t("demoTour.sectionBody"),
      hint: t("demoTour.sectionHint"),
    },
    {
      id: "identity",
      href: targets.figIdentityId
        ? `#/identities/${targets.figIdentityId}`
        : "#/identities",
      workspaceLabel: t("demoTour.exploreBotanicalIdentities"),
      title: t("demoTour.identityTitle"),
      body: t("demoTour.identityBody"),
      hint: t("demoTour.identityHint"),
    },
    {
      id: "enrichment",
      href: targets.figIdentityId
        ? `#/identities/${targets.figIdentityId}?tab=about`
        : "#/enrichment",
      workspaceLabel: t("demoTour.exploreEnrichment"),
      title: t("demoTour.enrichmentTitle"),
      body: t("demoTour.enrichmentBody"),
      hint: t("demoTour.enrichmentHint"),
    },
    {
      id: "plant",
      href: targets.figPlantId ? `#/plants/${targets.figPlantId}` : "#/plants",
      workspaceLabel: t("demoTour.collectionPlants"),
      title: t("demoTour.plantTitle"),
      body: t("demoTour.plantBody"),
      hint: t("demoTour.plantHint"),
    },
    {
      id: "lineage",
      href: targets.figPlantId
        ? `#/lineage/plant/${targets.figPlantId}`
        : "#/lineage",
      workspaceLabel: t("demoTour.exploreLineage"),
      title: t("demoTour.lineageTitle"),
      body: t("demoTour.lineageBody"),
      hint: t("demoTour.lineageHint"),
    },
    {
      id: "sowing",
      href: targets.sowingId ? `#/sowings/${targets.sowingId}` : "#/sowings",
      workspaceLabel: t("demoTour.collectionSowings"),
      title: t("demoTour.sowingTitle"),
      body: t("demoTour.sowingBody"),
      hint: t("demoTour.sowingHint"),
    },
    {
      id: "media",
      href: "#/media",
      workspaceLabel: t("demoTour.exploreMedia"),
      title: t("demoTour.mediaTitle"),
      body: t("demoTour.mediaBody"),
      hint: t("demoTour.mediaHint"),
    },
    {
      id: "geography",
      href: targets.figIdentityId
        ? `#/geography/species-distribution?identity=${targets.figIdentityId}`
        : "#/geography/species-distribution",
      workspaceLabel: t("demoTour.exploreGeography"),
      title: t("demoTour.geographyTitle"),
      body: t("demoTour.geographyBody"),
      hint: t("demoTour.geographyHint"),
    },
    {
      id: "workflows",
      href: "#/events",
      workspaceLabel: t("demoTour.activityJournal"),
      title: t("demoTour.workflowsTitle"),
      body: t("demoTour.workflowsBody"),
      hint: t("demoTour.workflowsHint"),
    },
    {
      id: "schedule",
      href: "#/schedule",
      workspaceLabel: t("demoTour.activitySchedule"),
      title: t("demoTour.scheduleTitle"),
      body: t("demoTour.scheduleBody"),
      hint: t("demoTour.scheduleHint"),
    },
    {
      id: "orders",
      href: "#/orders",
      workspaceLabel: t("demoTour.sourcingOrders"),
      title: t("demoTour.ordersTitle"),
      body: t("demoTour.ordersBody"),
      hint: t("demoTour.ordersHint"),
    },
    {
      id: "acquisitions",
      href: "#/acquisitions",
      workspaceLabel: t("demoTour.sourcingAcquisitions"),
      title: t("demoTour.acquisitionsTitle"),
      body: t("demoTour.acquisitionsBody"),
      hint: t("demoTour.acquisitionsHint"),
    },
    {
      id: "finish",
      href: "#/dashboard",
      workspaceLabel: t("demoTour.today"),
      title: t("demoTour.finishTitle"),
      body: t("demoTour.finishBody"),
      hint: t("demoTour.finishHint"),
      actions: [
        {
          kind: "external-link",
          label: t("demoExperience.installFlorabase"),
          href: DEMO_INSTALL_URL,
          variant: "primary",
        },
        {
          kind: "close",
          label: t("demoTour.exploreFreely"),
          variant: "secondary",
        },
      ],
    },
  ];
}

export function hasExplicitTourParam(search: string, hash: string): boolean {
  const searchParams = new URLSearchParams(search);
  if (searchParams.get("tour") === "1") return true;
  const queryIndex = hash.indexOf("?");
  if (queryIndex === -1) return false;
  return new URLSearchParams(hash.slice(queryIndex + 1)).get("tour") === "1";
}

export function readTourDismissed(): boolean {
  try {
    return window.sessionStorage.getItem(DEMO_TOUR_DISMISSED_KEY) === "true";
  } catch {
    return false;
  }
}

export function writeTourDismissed(dismissed: boolean): void {
  try {
    if (dismissed) {
      window.sessionStorage.setItem(DEMO_TOUR_DISMISSED_KEY, "true");
    } else {
      window.sessionStorage.removeItem(DEMO_TOUR_DISMISSED_KEY);
    }
  } catch {
    // Ignore storage unavailability in restricted browser contexts.
  }
}
