import { getT } from "../../i18n";
import { shellCatalog } from "../../i18n/catalogs/shell";
import type { TourStep } from "./types";

const t = getT(shellCatalog);

export function buildFirstSignInTourSteps(): readonly TourStep[] {
  return [
    {
      id: "welcome",
      href: "#/dashboard",
      workspaceLabel: t("firstSignInTour.today"),
      title: t("firstSignInTour.welcomeTitle"),
      body: t("firstSignInTour.welcomeBody"),
      hint: t("firstSignInTour.welcomeHint"),
    },
    {
      id: "record",
      href: "#/record",
      workspaceLabel: t("firstSignInTour.record"),
      title: t("firstSignInTour.recordTitle"),
      body: t("firstSignInTour.recordBody"),
      hint: t("firstSignInTour.recordHint"),
      target: "record-button",
    },
    {
      id: "workspaces",
      href: "#/collection",
      workspaceLabel: t("firstSignInTour.collection"),
      title: t("firstSignInTour.workspacesTitle"),
      body: t("firstSignInTour.workspacesBody"),
      hint: t("firstSignInTour.workspacesHint"),
      target: "workspace-nav",
    },
    {
      id: "section",
      href: "#/plants",
      workspaceLabel: t("firstSignInTour.sectionLabel"),
      title: t("firstSignInTour.sectionTitle"),
      body: t("firstSignInTour.sectionBody"),
      hint: t("firstSignInTour.sectionHint"),
    },
    {
      id: "enrichment",
      href: "#/enrichment",
      workspaceLabel: t("firstSignInTour.enrichmentLabel"),
      title: t("firstSignInTour.enrichmentTitle"),
      body: t("firstSignInTour.enrichmentBody"),
      hint: t("firstSignInTour.enrichmentHint"),
    },
    {
      id: "data-sources",
      href: "#/data-sources",
      workspaceLabel: t("firstSignInTour.settingsDataSources"),
      title: t("firstSignInTour.dataSourcesTitle"),
      body: t("firstSignInTour.dataSourcesBody"),
      hint: t("firstSignInTour.dataSourcesHint"),
    },
    {
      id: "sourcing",
      href: "#/sourcing",
      workspaceLabel: t("firstSignInTour.sourcingLabel"),
      title: t("firstSignInTour.sourcingTitle"),
      body: t("firstSignInTour.sourcingBody"),
      hint: t("firstSignInTour.sourcingHint"),
    },
    {
      id: "schedule",
      href: "#/schedule",
      workspaceLabel: t("firstSignInTour.scheduleLabel"),
      title: t("firstSignInTour.scheduleTitle"),
      body: t("firstSignInTour.scheduleBody"),
      hint: t("firstSignInTour.scheduleHint"),
    },
    {
      id: "labels",
      href: "#/labels",
      workspaceLabel: t("firstSignInTour.labelsLabel"),
      title: t("firstSignInTour.labelsTitle"),
      body: t("firstSignInTour.labelsBody"),
      hint: t("firstSignInTour.labelsHint"),
    },
    {
      id: "export",
      href: "#/import-export",
      workspaceLabel: t("firstSignInTour.exportLabel"),
      title: t("firstSignInTour.exportTitle"),
      body: t("firstSignInTour.exportBody"),
      hint: t("firstSignInTour.exportHint"),
    },
    {
      id: "ready",
      href: "#/dashboard",
      workspaceLabel: t("firstSignInTour.today"),
      title: t("firstSignInTour.readyTitle"),
      body: t("firstSignInTour.readyBody"),
      hint: t("firstSignInTour.readyHint"),
      actions: [
        {
          kind: "navigate",
          label: t("firstSignInTour.addFirstSpecies"),
          href: "#/record?flow=add-species",
          variant: "primary",
        },
        {
          kind: "navigate",
          label: t("firstSignInTour.importSpreadsheet"),
          href: "#/import-export",
          variant: "secondary",
        },
        {
          kind: "close",
          label: t("firstSignInTour.close"),
          variant: "secondary",
        },
      ],
    },
  ];
}
