import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";

const t = getT(shellCatalog);
export interface DemoTourStep {
  readonly id: string;
  readonly href: string;
  readonly workspaceLabel: string;
  readonly title: string;
  readonly body: string;
  readonly hint: string;
}

export const DEMO_INSTALL_URL =
  "https://github.com/alessandrorossato/florabase/blob/main/docs/operate/installation.md";
export const DEMO_TOUR_DISMISSED_KEY = "florabase.demo.tour-dismissed.v1";

export const DEMO_TOUR_STEPS: readonly DemoTourStep[] = [
  {
    id: "today",
    href: "#/dashboard",
    workspaceLabel: t("tourSteps.today"),
    title: t("tourSteps.welcomeToFlorabase"),
    body: t("tourSteps.youAreExploringALive"),
    hint: t("tourSteps.useTheCardsBelowOr"),
  },
  {
    id: "identities",
    href: "#/identities",
    workspaceLabel: t("tourSteps.exploreBotanicalIdentities"),
    title: t("tourSteps.botanicalIdentitiesTaxonomyHistory"),
    body: t("tourSteps.authorIncompleteFriendlySpeciesProfiles"),
    hint: t("tourSteps.openAnySpeciesFromThe"),
  },
  {
    id: "seeds",
    href: "#/seeds",
    workspaceLabel: t("tourSteps.collectionSeedsSowings"),
    title: t("tourSteps.seedLotsSowingsGermination"),
    body: t("tourSteps.trackSeedSourcesPartialCollection"),
    hint: t("tourSteps.switchToSowingsInThe"),
  },
  {
    id: "plants",
    href: "#/plants",
    workspaceLabel: t("tourSteps.collectionPlantsCuttings"),
    title: t("tourSteps.livingPlantsGroupsCuttings"),
    body: t("tourSteps.manageIndividualSpecimensAndQuantity"),
    hint: t("tourSteps.clickAnyPlantToReview"),
  },
  {
    id: "lineage",
    href: "#/lineage",
    workspaceLabel: t("tourSteps.exploreLineageTaxonomy"),
    title: t("tourSteps.explicitProvenanceLineageChains"),
    body: t("tourSteps.traceEverySpecimenBackThrough"),
    hint: t("tourSteps.visitTaxonomyInTheExplore"),
  },
  {
    id: "geography",
    href: "#/geography",
    workspaceLabel: t("tourSteps.exploreGeography"),
    title: t("tourSteps.originsNativeRangesDistribution"),
    body: t("tourSteps.keepLocalProvenanceSitesAnd"),
    hint: t("tourSteps.switchTabsInsideGeographyTo"),
  },
  {
    id: "schedule",
    href: "#/schedule",
    workspaceLabel: t("tourSteps.activityScheduleSelfHosting"),
    title: t("tourSteps.plannedCareQrLabelsSelf"),
    body: t("tourSteps.planUpcomingCareInList"),
    hint: t("tourSteps.trySwitchingColorThemesFrom"),
  },
];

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
