import type { ProtectedRequestCapability } from "../../auth/api";
import { listBotanicalIdentities } from "../../botanical-identities/api";
import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";
import { listPlants } from "../../plants/api";
import type { TourStep } from "../tour/types";

const t = getT(shellCatalog);

export const DEMO_INSTALL_URL =
  "https://github.com/alessandrorossato/florabase/blob/main/docs/operate/installation.md";
export const DEMO_TOUR_DISMISSED_KEY = "florabase.demo.tour-dismissed.v1";

export interface DemoTourTargets {
  readonly figIdentityId: string | null;
  readonly figPlantId: string | null;
}

export const EMPTY_DEMO_TOUR_TARGETS: DemoTourTargets = {
  figIdentityId: null,
  figPlantId: null,
};

function matchesText(
  value: string | null | undefined,
  expected: string,
): boolean {
  return (value ?? "").trim().toLowerCase() === expected;
}

/**
 * Resolves the showcase fig botanical identity (Ficus carica 'Dottato') and
 * plant ("Fig, mother tree") using existing read-only endpoints.
 * Any failure or missing record degrades cleanly to `null` so the step opens
 * the matching list instead.
 */
export async function resolveDemoTourTargets(
  capability: ProtectedRequestCapability,
  signal?: AbortSignal,
): Promise<DemoTourTargets> {
  const [identitiesResult, plantsResult] = await Promise.allSettled([
    listBotanicalIdentities(capability, signal),
    listPlants(capability, signal),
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

  return { figIdentityId, figPlantId };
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
      id: "schedule",
      href: "#/schedule",
      workspaceLabel: t("demoTour.activitySchedule"),
      title: t("demoTour.scheduleTitle"),
      body: t("demoTour.scheduleBody"),
      hint: t("demoTour.scheduleHint"),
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
